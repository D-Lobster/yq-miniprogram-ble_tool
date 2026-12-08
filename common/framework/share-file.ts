/**
 * @file common/framework/share-file.ts
 * @brief Synchronous text-file export for WeChat's user-gesture-only share API.
 */

/**
 * Write the file and invoke shareFileMessage in the same synchronous call stack.
 *
 * IMPORTANT:
 * wx.shareFileMessage must be called from a real user TAP gesture. Do not use
 * asynchronous writeFile callbacks, Promise continuations, timers or await
 * between the tap handler and shareFileMessage.
 */
export interface ShareTextFileOptions {
  filePath: string
  fileName?: string
  data: string
  success?: WechatMiniprogram.ShareFileMessageOption['success']
  fail?: WechatMiniprogram.ShareFileMessageOption['fail']
  complete?: WechatMiniprogram.ShareFileMessageOption['complete']
}

export function shareTextFileFromTap(options: ShareTextFileOptions): void {
  const { data, ...shareOptions } = options
  wx.getFileSystemManager().writeFileSync(shareOptions.filePath, data, 'utf8')
  wx.shareFileMessage(shareOptions)
}
