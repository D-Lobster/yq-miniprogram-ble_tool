/**
 * @file storage.ts
 * @brief 本地存储封装
 * @date 2026-06-30
 */

/** 读取存储（wx API 对缺失 key 返回空串，`!== ''` 为此防御） */
function getStorage<T>(key: string, defaultValue: T): T {
  try {
    const val = wx.getStorageSync(key)
    // wx.getStorageSync 对不存在的 key 返回 '' 或 undefined，均视为缺失
    return val !== '' && val !== undefined ? val : defaultValue
  } catch {
    return defaultValue
  }
}

/** 写入存储 */
function setStorage(key: string, value: unknown): void {
  try {
    wx.setStorageSync(key, value)
  } catch (e) {
    console.warn(`[storage] 写入失败 key=${key}`, e)
  }
}

/** 删除存储 */
function removeStorage(key: string): void {
  try {
    wx.removeStorageSync(key)
  } catch {
    // 忽略
  }
}

/** 清空所有存储 */
function clearStorage(): void {
  try {
    wx.clearStorageSync()
  } catch {
    // 忽略
  }
}

export { getStorage, setStorage, removeStorage, clearStorage }
