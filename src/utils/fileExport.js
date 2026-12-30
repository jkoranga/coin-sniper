// Universal file export helper:
// - Inside Android APK WebView: bridges Base64 bytes to CoinsSniperNative.saveExportFile()
//   so JSON, CSV, and PNG exports save directly to the device Downloads folder.
// - In regular web browsers: uses standard <a download> with Blob URL.

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const result = String(reader.result || '')
      const idx = result.indexOf('base64,')
      resolve(idx >= 0 ? result.slice(idx + 7) : result)
    }
    reader.onerror = () => reject(reader.error || new Error('Failed to encode file'))
    reader.readAsDataURL(blob)
  })
}

export function isNativeExportAvailable() {
  return typeof window !== 'undefined' && typeof window.CoinsSniperNative?.saveExportFile === 'function'
}

export function showNativeToast(message) {
  if (typeof window !== 'undefined' && typeof window.CoinsSniperNative?.showToast === 'function') {
    window.CoinsSniperNative.showToast(String(message || ''))
  }
}

export async function exportBlob(blob, fileName, mimeType = '', notifyUser = true) {
  if (!blob) return false
  const resolvedMime = mimeType || blob.type || 'application/octet-stream'

  if (isNativeExportAvailable()) {
    try {
      const base64 = await blobToBase64(blob)
      return Boolean(window.CoinsSniperNative.saveExportFile(fileName, resolvedMime, base64, notifyUser))
    } catch {
      return false
    }
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
  return true
}

export async function exportTextFile(content, fileName, mimeType = 'text/plain;charset=utf-8', notifyUser = true) {
  const blob = new Blob([content], { type: mimeType })
  return exportBlob(blob, fileName, mimeType, notifyUser)
}
