/**
 * Aegis 日志/设备枚举，与官方 aegis-mp-sdk@1.39.4 逐值对齐。
 *
 * ⚠️ 这些值是服务端约定的分桶依据，改一个数字就会让看板数据落错桶，
 *   新增可以，改动/删除不行。
 * 来源：node_modules/aegis-mp-sdk/lib/packages/core/src/interface/log.d.ts
 */
export enum LogType {
  INFO_ALL = "-1", // aegis.infoAll 上报的日志，不受白名单限制
  API_RESPONSE = "1", // 白名单中的用户，页面上的所有 API 返回都将会被上报
  INFO = "2", // aegis.info 上报的日志
  ERROR = "4", // js 错误
  PROMISE_ERROR = "8", // promise 错误
  AJAX_ERROR = "16", // ajax 错误
  SCRIPT_ERROR = "32", // script 加载失败
  IMAGE_ERROR = "64", // 图片加载失败
  CSS_ERROR = "128", // css 加载失败
  CONSOLE_ERROR = "256", // console.error 监控（目前暂未支持）
  MEDIA_ERROR = "512", // 音视频加载失败
  RET_ERROR = "1024", // retcode 返回码异常
  PAGE_LOAD = "1025", // 页面加载耗时
  SLOW_PAGE_LOAD = "1026", // 页面加载缓慢
  SLOW_NET_REQUEST = "1027", // 接口请求缓慢
  ASSERT_REQUEST = "1028", // 静态资源请求
  SLOW_ASSET_REQUEST = "1029", // 静态资源请求缓慢
  CLICK_EVENT = "1030", // 点击事件
  CONSOLE_LOG = "1031", // console.log 监控
  BLANK_SCREEN = "1032", // 白屏
  MEMORY_OOM = "1033", // 内存告警
  LAG_MONITOR = "1034", // 卡顿
  NORESPONSE_LOG = "1035", // 无响应
  REPORT = "2048", // aegis.report 上报日志默认 level
  PV = "4096", // 页面 PV
  EVENT = "8192", // 自定义事件
  SPEED_EVENT = "8193", // 自定义测速事件
  PAGE_NOT_FOUND_ERROR = "16384", // 小程序 页面不存在
  WEBSOCKET_ERROR = "32768", // websocket 错误
  BRIDGE_ERROR = "65536", // js bridge 错误
  LAZY_LOAD_ERROR = "131072", // 懒加载失败
  CRASH_ERROR = "262144", // 崩溃
}

/**
 * bean.platform 的取值。
 * ⚠️ 未知平台是 100 而不是 0，简版把枚举下标当值用，unknown 发成了 0，服务端识别不了。
 */
export enum PlatTypeNum {
  android = 1,
  ios = 2,
  windows = 3,
  macos = 4,
  linux = 5,
  devtools = 6,
  other = 100,
}

/**
 * bean.netType 的取值。
 * ⚠️ 同上，unknown 是 100 不是 0。
 */
export enum NetworkTypeNum {
  wifi = 1,
  net2g = 2,
  net3g = 3,
  net4g = 4,
  net5g = 5,
  net6g = 6,
  unknown = 100,
}
