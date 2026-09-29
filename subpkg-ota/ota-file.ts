/**
 * @file ota-file.ts
 * @brief OTA 固件文件读写
 * @date 2026-06-30
 */

export interface FileInfo {
  name: string
  path: string
  size: number
}

/** 选择固件 .bin 文件 */
export function pickFirmwareFile(): Promise<FileInfo> {
  return new Promise<FileInfo>((resolve, reject) => {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['bin'],
      success: (res) => {
        const temp = res.tempFiles[0]
        const fs = wx.getFileSystemManager()
        fs.saveFile({
          tempFilePath: temp.path,
          success: (saveRes) => {
            resolve({
              name: temp.name,
              path: saveRes.savedFilePath,
              size: temp.size,
            })
          },
          fail: (e) => reject(new Error(`保存文件失败: ${e.errMsg}`)),
        })
      },
      fail: (e) => {
        if (e.errMsg.includes('cancel')) {
          reject(new Error('用户取消了选择'))
          return
        }
        reject(new Error(`选择文件失败: ${e.errMsg}`))
      },
    })
  })
}

/** 选择签名 .bin 文件（可选） */
export function pickSignatureFile(): Promise<FileInfo> {
  return new Promise<FileInfo>((resolve, reject) => {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['bin'],
      success: (res) => {
        const temp = res.tempFiles[0]
        const fs = wx.getFileSystemManager()
        fs.saveFile({
          tempFilePath: temp.path,
          success: (saveRes) => {
            resolve({
              name: temp.name,
              path: saveRes.savedFilePath,
              size: temp.size,
            })
          },
          fail: (e) => reject(new Error(`保存文件失败: ${e.errMsg}`)),
        })
      },
      fail: (e) => {
        if (e.errMsg.includes('cancel')) {
          reject(new Error('用户取消了选择'))
          return
        }
        reject(new Error(`选择文件失败: ${e.errMsg}`))
      },
    })
  })
}

/** 读取文件为 ArrayBuffer */
export function readBinaryFile(path: string): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const fs = wx.getFileSystemManager()
    fs.readFile({
      filePath: path,
      success: (res) => {
        if (!(res.data instanceof ArrayBuffer)) {
          reject(new Error('文件数据格式错误'))
          return
        }
        resolve(res.data)
      },
      fail: (e) => reject(new Error(`读取文件失败: ${e.errMsg}`)),
    })
  })
}

/** 删除本地缓存文件 */
export function deleteFile(path: string): Promise<void> {
  return new Promise<void>((resolve) => {
    const fs = wx.getFileSystemManager()
    fs.removeSavedFile({
      filePath: path,
      success: () => resolve(),
      fail: () => resolve(), // 删除失败不报错
    })
  })
}
