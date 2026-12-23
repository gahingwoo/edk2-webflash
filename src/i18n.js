// English and Simplified Chinese. The language is localStorage.lang ("en" or
// "zh") when the masthead button has set it, else the browser's.
//
//   t(key, vars)  a message below, with {name} replaced from vars
//   L(en, zh)     a text with both languages, for boards.js
//   tr(text)      a string, or an L() text in the current language
//
// Texts that Maskrom Studio has too are in shared-texts.js, made from its
// messages by scripts/update-maskrom.py; those here are this page's own.
import { SHARED } from './shared-texts.js?v=WASM_HASH';

const M = {
  // page
  'page.title': ['EDK2 Webflash', 'EDK2 网页刷写'],
  'page.docs': ['Documentation', '文档'],
  'page.maskrom': ['Maskrom Studio', 'Maskrom Studio'],
  'page.maskrom.title': ['Desktop app for Windows, macOS and Linux', '桌面版，支持 Windows、macOS 和 Linux'],
  'page.releases': ['Releases', '发布'],
  'page.lang': ['English', '简体中文'],
  'page.lang.aria': ['Display language', '显示语言'],
  'page.theme.aria': ['Toggle light and dark theme', '切换浅色和深色主题'],
  'step.board': ['Board', '开发板'],
  'step.firmware': ['What to write', '写入内容'],
  'fw.studio': ['This page writes only the firmware and the images listed here. To install Windows, Armbian or both, use {link}: it writes the firmware, the system and its drivers in one go, without a USB stick.', '这个页面只写入固件和这里列出的镜像。要安装 Windows、Armbian 或者两个都装，请用 {link}：它一次写好固件、系统和驱动，不需要 U 盘。'],
  'fw.studio.one': ['This page writes only the firmware. To install Windows or Armbian, use {link}: it writes the system and its drivers without a USB stick.', '这个页面只写入固件。要安装 Windows 或 Armbian，请用 {link}：它会写入系统和驱动，不需要 U 盘。'],
  'step.write': ['Connect and write', '连接并写入'],
  'steps': ['Steps', '步骤'],
  'back': ['Back', '上一步'],
  'next': ['Next', '下一步'],

  'alert.info': ['Info alert', '提示'],
  'alert.success': ['Success alert', '成功'],
  'alert.warning': ['Warning alert', '警告'],
  'alert.danger': ['Danger alert', '错误'],

  // step 1
  'board.lead': ['The board to write. Each one says where its firmware goes.', '选择要写入的开发板。每块板下面写着它的固件装在哪里。'],
  'board.label': ['Board', '开发板'],
  'board.desc': ['{soc}. Firmware on the {storage}; UEFI firmware {version}.', '{soc}。固件位于 {storage}；UEFI 固件 {version}。'],
  'board.note.other': ['The {board} image comes from {repo} release {link}.', '{board} 的镜像来自 {repo} 正式版 {link}。'],
  'board.note.otherLatest': ['The {board} image comes from the latest {link} release.', '{board} 的镜像来自最新的 {link} 正式版。'],
  'board.note.release': ['The UEFI images of the RK3576 boards come from edk2-rk3576 release {link}. A board whose image did not change in that release keeps its older version. Pre-releases and CI builds can be chosen in the next step.',
    'RK3576 开发板的 UEFI 镜像来自 edk2-rk3576 正式版 {link}。该版本没有改动的开发板沿用较早的版本。预发布版和 CI 构建可以在下一步选择。'],
  'board.note.latest': ['The UEFI images of the RK3576 boards come from the latest {link}.', 'RK3576 开发板的 UEFI 镜像来自最新的 {link}。'],
  'board.note.latestLink': ['edk2-rk3576 release', 'edk2-rk3576 正式版'],

  // step 2
  'fw.lead': ['For the {storage} of the {board}.', '写入 {board} 的 {storage}。'],
  'fw.custom': ['A file from this computer', '这台电脑上的文件'],
  'fw.custom.note': ['A raw image (.img or .bin) for this board, written from sector 0.', '适用于这块开发板的原始镜像（.img 或 .bin），从扇区 0 开始写入。'],
  'fw.chooseFile': ['Choose a file', '选择文件'],
  'fw.noFile': ['No file chosen', '未选择文件'],
  'fw.notInChannel': ['This build has no image for this board.', '这个构建没有这块开发板的镜像。'],
  'file.packed.title': ['This file is packed', '这是压缩文件'],
  'file.packed': ['Unpack it on this computer and choose the .img file inside. {link} unpacks system images by itself.', '请先在这台电脑上解压，再选择里面的 .img 文件。{link} 可以自动解压系统镜像。'],
  'file.windows.title': ['This is an installation disc or a Windows file', '这是安装光盘镜像或 Windows 文件'],
  'file.windows': ['It does not start when it is written as it is. To install Windows, use {link}.', '直接写入后无法启动。要安装 Windows，请用 {link}。'],
  'file.factory.title': ['This is a factory image (update.img)', '这是出厂镜像（update.img）'],
  'file.factory': ['This page cannot unpack it. Use {link}, or the tool of the board maker.', '这个页面无法解开它。请用 {link}，或者开发板厂商的工具。'],
  'file.large.title': ['This looks like a whole system: {size}', '这看起来是整个系统：{size}'],
  'file.large': ['{link} suits it better: it checks what it wrote as far as the board allows. This page writes the file as it is and does not read it back.', '{link} 更合适：它会在开发板允许的范围内校验写入的内容。这个页面按原样写入文件，不会读回。'],
  'channel.label': ['UEFI firmware from', 'UEFI 固件来源'],
  'channel.stable': ['Release', '正式版'],
  'channel.prerelease': ['Pre-release', '预发布版'],
  'channel.ci': ['CI build', 'CI 构建'],
  'channel.stable.desc': ['The latest release, {tag}. Recommended.', '最新正式版 {tag}。推荐使用。'],
  'channel.prerelease.desc': ['The newest release, pre-releases included: {tag}. Newer than the release and less tried.', '包括预发布版在内最新的发布：{tag}。比正式版新，但测试更少。'],
  'channel.prerelease.same': ['There is no pre-release newer than release {tag}, so this is the same firmware as Release.', '目前没有比正式版 {tag} 更新的预发布版，所以这里与正式版是同一个固件。'],
  'channel.ci.desc': ['The latest successful build of main. It has not been run on a board.', 'main 分支最新一次成功构建，没有在开发板上运行过。'],
  'channel.unavailable': ['Not on this site at the moment.', '本站目前没有。'],
  'source.release': ['{repo} release {link}. This board has no pre-releases or CI builds here.', '{repo} 正式版 {link}。这块开发板在这里没有预发布版和 CI 构建。'],
  'channel.loading': ['Loading the list of builds.', '正在读取构建列表。'],
  'ci.title': ['CI build, not tested on a board', 'CI 构建，未在开发板上验证'],
  'ci.body': ['This is commit {commit} of edk2-rk3576, built {time}. Nobody has run it on a board, so it may not start. If it does not, write a release the same way: MaskROM always works.', '这是 edk2-rk3576 的提交 {commit}，构建于 {time}。还没有人在开发板上运行过，可能无法启动。如果不能启动，用同样的方法写回正式版即可：MaskROM 始终可用。'],
  'ci.unknownCommit': ['(unknown)', '（未知）'],
  'pre.title': ['Pre-release', '预发布版'],
  'pre.body': ['{tag} is a pre-release: newer than release {stable} and less tried.', '{tag} 是预发布版：比正式版 {stable} 新，但测试更少。'],

  // step 3
  'write.lead': ['Nothing is written yet. Put the board in flashing mode, then go on.', '尚未写入任何内容。先让开发板进入刷机模式，再继续。'],
  'review.board': ['Board', '开发板'],
  'review.firmware': ['Firmware', '固件'],
  'review.source': ['From', '来源'],
  'review.source.other': ['{repo} release {link}', '{repo} 正式版 {link}'],
  'review.source.release': ['edk2-rk3576 release {link}', 'edk2-rk3576 正式版 {link}'],
  'review.source.prerelease': ['edk2-rk3576 pre-release {link}', 'edk2-rk3576 预发布版 {link}'],
  'review.source.ci': ['edk2-rk3576 CI build of commit {commit}, built {time}. Not run on a board.', 'edk2-rk3576 提交 {commit} 的 CI 构建，构建于 {time}。未在开发板上运行过。'],
  'review.file': ['File', '文件'],
  'review.sha': ['SHA-256', 'SHA-256'],
  'review.to': ['Written to', '写入位置'],
  'review.to.value': ['{storage}, from sector {lba}, {size}', '{storage}，从扇区 {lba} 开始，{size}'],
  'review.size.part': ['{mib} MiB of the image', '镜像中的 {mib} MiB'],
  'review.size.whole': ['the whole image', '整个镜像'],
  'cf.what': ['Written', '写入内容'],
  'cf.replaced': ['Replaced: {where}', '会被替换：{where}'],
  'cf.time.large': ['A file of this size takes long. The progress bar shows how far it is.', '这么大的文件需要较长时间，进度条会显示进度。'],
  'cf.checked.image': ['The SHA-256 of the download, before anything is written. After that, the board reports for every part whether it was written.', '写入之前校验下载内容的 SHA-256。之后由开发板报告每一部分是否写入成功。'],
  'cf.checked.file': ['The size, before anything is written. After that, the board reports for every part whether it was written.', '写入之前检查大小。之后由开发板报告每一部分是否写入成功。'],
  'cf.readBack': ['Read back', '读回校验'],
  'cf.readBack.no': ['No. This page does not read back what it wrote. Maskrom Studio does, for the first 32 MiB: past that the board\'s loader does not answer correctly.', '不读回。这个页面不会读回写入的内容。Maskrom Studio 会读回前 32 MiB；再往后，开发板的加载程序返回的数据不可靠。'],
  'maskrom.title': ['Put the board in flashing mode (MaskROM)', '让开发板进入刷机模式（MaskROM）'],
  'maskrom.more': ['More in the {docs}.', '详见{docs}。'],
  'win.off': ['This page cannot write from Windows', '这个页面不能在 Windows 上写入'],
  'win.studio': ['Use {link}. From a PC with Windows (x64) it installs Windows or Armbian on the TaishanPi 3M over USB, and writes SD cards and drives for the other boards. For anything else, open this page on Linux or macOS.', '请用 {link}。在 x64 版 Windows 电脑上，它可以通过 USB 给泰山派 3M 安装 Windows 或 Armbian，也可以为其他开发板写入 SD 卡和硬盘。其他情况请在 Linux 或 macOS 上打开这个页面。'],
  'win.note': ['Not possible from Windows: use Maskrom Studio, Linux or macOS.', 'Windows 上不能写入：请用 Maskrom Studio、Linux 或 macOS。'],
  'sys.label': ['This computer', '这台电脑'],
  'sys.windows': ['Windows', 'Windows'],
  'sys.macos': ['macOS', 'macOS'],
  'sys.linux': ['Linux', 'Linux'],
  'sys.linux.text': ['No driver is needed, but Linux must allow the use of the board. Run this once, then connect the board again:', '不需要驱动，但 Linux 要允许访问开发板。运行一次下面的命令，然后重新连接开发板：'],
  'sys.other': ['Seen as {system}. You are looking at the steps for another one.', '检测到的是 {system}，现在显示的是另一个系统的步骤。'],
  'sys.copy': ['Copy the command', '复制命令'],
  'sys.copied': ['Copied', '已复制'],
  'win.driver': ["If you replaced the board's driver, go back to Rockchip's: in Device Manager, uninstall the board (USB ID 2207) with the box that deletes the driver ticked, unplug it, then install Rockchip's DriverAssistant.",
    '如果换过这块开发板的驱动，请换回瑞芯微官方驱动：在设备管理器里卸载该设备（USB ID 2207），勾选删除驱动程序，拔下开发板，再安装瑞芯微的 DriverAssistant。'],
  'run.denied': ['The browser found the board but could not open it. Nothing was written.', '浏览器找到了开发板，但无法打开。未写入任何内容。'],
  'maskrom.docs': ['flashing instructions', '刷写说明'],
  'run.open': ['Write the board', '写入开发板'],
  'run.connect': ['Connect and write', '连接并写入'],
  'run.retry': ['Try again', '重试'],
  'run.writing': ['Writing', '正在写入'],
  'run.again': ['Write again', '再次写入'],
  'run.starting': ['Starting', '正在开始'],
  'run.written': ['Written', '已写入'],
  'run.stopped': ['Stopped', '已停止'],
  'run.log': ['Log', '日志'],
  'run.failed': ['The write did not finish', '写入没有完成'],
  'run.noDevice': ['No device chosen', '未选择设备'],
  'run.noDevice.body': ['No device was chosen. Nothing was written.', '没有选择设备。未写入任何内容。'],
  'run.notReadBack': ['The board reported every part as written. This page does not read it back.', '开发板报告所有部分都已写入。这个页面不会读回校验。'],
  'next.lead': ['What to do now:', '接下来：'],
  'next.device': ['If the list was empty, put the board in flashing mode again with the steps above and use a data cable straight into this computer. Then click Try again.', '如果列表是空的，请按上面的步骤让开发板重新进入刷机模式，并用能传数据的线直接接到这台电脑，然后点“重试”。'],
  'next.maskrom': ['Put the board in flashing mode again with the steps above, then click Try again.', '按上面的步骤让开发板重新进入刷机模式，然后点“重试”。'],
  'next.reload': ['Reload this page and start again.', '重新加载这个页面，再从头开始。'],
  'next.source': ['Go back one step and choose another image.', '返回上一步，选择另一个镜像。'],
  'next.access.linux': ['Run the command under "This computer" once, connect the board again in flashing mode, then click Try again.', '运行一次“这台电脑”下面的命令，让开发板在刷机模式下重新连接，然后点“重试”。'],
  'next.access.macos': ['Close Maskrom Studio and any virtual machine, connect the board again in flashing mode, then click Try again.', '关闭 Maskrom Studio 和所有虚拟机，让开发板在刷机模式下重新连接，然后点“重试”。'],
  'reconnect.title': ['Choose the board again', '再次选择开发板'],
  'reconnect.body': ['The loader is running and the board has come back as a new USB device. Reconnect the cable if the board does not show up.', '加载程序已在运行，开发板以新的 USB 设备重新出现。如果没有出现，请重新插拔数据线。'],
  'reconnect.button': ['Choose the board', '选择开发板'],
  'reconnect.retry': ['No device was chosen. Try again.', '没有选择设备，请重试。'],
  'note.chooseFile': ['Choose a file first.', '请先选择文件。'],
  'note.noUsb': ['This browser cannot reach USB devices.', '这个浏览器无法访问 USB 设备。'],
  'note.toolError': ['The write tool did not load.', '写入工具没有加载。'],
  'note.loading': ['Loading the write tool.', '正在加载写入工具。'],
  'note.chooseOther': ['Choose another file.', '请选择另一个文件。'],
  'note.running': ['Keep this page open and the cable connected.', '请保持此页面打开、数据线连接。'],
  'notice.noUsb.title': ['{browser} cannot reach USB devices', '{browser} 无法访问 USB 设备'],
  'notice.noUsb.this': ['This browser', '这个浏览器'],
  'notice.noUsb.body': ['Writing a board needs WebUSB. Open this page in Chrome or Edge on this computer.', '写入开发板需要 WebUSB。请在这台电脑上用 Chrome 或 Edge 打开这个页面。'],
  'notice.noUsb.phone': ['Writing a board needs a computer: open this page there in Chrome or Edge. You can still look through the steps here.', '写入开发板需要电脑：请在电脑上用 Chrome 或 Edge 打开这个页面。你仍然可以在这里浏览各个步骤。'],
  'notice.isolated.title': ['The write tool could not start', '写入工具无法启动'],
  'notice.isolated.body': ['This page could not turn on cross-origin isolation, which the USB code needs. Reload the page; a private window or blocked service workers prevent it.', '此页面无法开启 USB 代码所需的跨源隔离。请重新加载页面；无痕窗口或被阻止的 Service Worker 会导致这个问题。'],
  'notice.tool.title': ['The write tool did not load', '写入工具没有加载'],
  'notice.tool.reload': ['Reload the page to try again.', '重新加载页面再试一次。'],

  // flash.js
  'flash.download': ['Could not download {name} ({why}). Nothing was written.', '无法下载 {name}（{why}）。未写入任何内容。'],
  'flash.sector': ['The image part does not start and end on a sector.', '镜像片段的起止位置没有对齐扇区。'],
  'flash.short': ['The image is {size} bytes, shorter than the {end} bytes this write expects. Nothing was written.', '镜像为 {size} 字节，短于这次写入需要的 {end} 字节。未写入任何内容。'],
  'flash.empty': ['The image is empty. Nothing was written.', '镜像为空。未写入任何内容。'],
  'flash.fit': ['The image does not fit the {storage} ({mib} MiB). Nothing was written.', '镜像超出 {storage} 的容量（{mib} MiB）。未写入任何内容。'],
  'flash.checksum': ['The downloaded {name} does not match its SHA-256 ({got} instead of {want}). Nothing was written.', '下载的 {name} 与其 SHA-256 不符（得到 {got}，应为 {want}）。未写入任何内容。'],
  'flash.size': ['The downloaded {name} is {size} bytes, not the {want} bytes it should be. Nothing was written.', '下载的 {name} 为 {size} 字节，应为 {want} 字节。未写入任何内容。'],
  'flash.noFit': ['The image has no FIT at sector {lba}.', '镜像在扇区 {lba} 处没有 FIT。'],
  'flash.fitLarge': ['The FIT header in the image is larger than expected.', '镜像中的 FIT 头比预期的大。'],
  'flash.noNvdata': ['The FIT in the image has no nvdata (UEFI settings) slot.', '镜像中的 FIT 没有 nvdata（UEFI 设置）区。'],
  'flash.nvMoved': ['The UEFI settings slot in this image starts at byte {at}, not at {want} where this write stops, so it cannot keep the settings.', '此镜像中的 UEFI 设置区从字节 {at} 开始，而不是这次写入停止的 {want}，因此无法保留设置。'],
  'flash.fitBad': ['The FIT at sector {lba} is malformed: its header cannot be read to the end.', '扇区 {lba} 处的 FIT 已损坏：无法完整读取其头部。'],
  'flash.fitNoData': ['The FIT image {name} has no data or no data size.', 'FIT 镜像 {name} 没有数据或数据大小。'],
  'flash.fitOutside': ['In this image, {name} lies outside the FIT area, sectors {from} to {to}.', '此镜像中的 {name} 位于 FIT 区域（扇区 {from} 到 {to}）之外。'],
  'flash.overVars': ['In this image, {name} overlaps the UEFI settings, sectors {from} to {to}, so a write that keeps the settings is not possible.', '此镜像中的 {name} 与 UEFI 设置（扇区 {from} 到 {to}）重叠，无法在保留设置的同时写入。'],
  'flash.nothing': ['{why} Nothing was written.', '{why}未写入任何内容。'],
  'flash.db': ['Sending the loader failed (rkdeveloptool db, exit {code}). Nothing was written.', '发送加载程序失败（rkdeveloptool db，退出码 {code}）。未写入任何内容。'],
  'flash.wl': ['The write failed (rkdeveloptool wl, exit {code}).', '写入失败（rkdeveloptool wl，退出码 {code}）。'],
  'flash.noSize': ['The board did not say how large its storage is. Nothing was written.', '开发板没有报告存储容量。未写入任何内容。'],
  'flash.tooLarge': ['The image does not fit the {storage}: it ends at byte {end}, the storage has {flash}. Nothing was written.', '镜像超出 {storage} 的容量：镜像结束于字节 {end}，存储只有 {flash} 字节。未写入任何内容。'],
  // question marks of this page; the others are Maskrom Studio's
  'help.channel': ['Which build', '选哪个版本'],
  'help.channel.text': ['Release is tested the most. The others are newer and may have faults. If you are unsure, stay with Release.', '正式版测试得最多，其他的更新，但可能有问题。不确定时用正式版。'],
  'help.whole': ['Whole image', '完整镜像'],
  'help.whole.text': ['The boot firmware (the program that starts the board, like the BIOS of a PC) with a new partition table. The system and the files on the board are lost. For a new board, or to start again.', '启动固件（开机时最先运行的程序，相当于电脑的 BIOS）和新的分区表。开发板上的系统和文件都会丢失。用于全新的开发板，或从头开始。'],
  'help.uboot': ['U-Boot', 'U-Boot'],
  'help.uboot.text': ['Another start-up program, common on Linux boards. Windows does not start from it. If you are unsure, choose the UEFI firmware.', '另一种启动程序，常见于 Linux 开发板，不能启动 Windows。不确定时选 UEFI 固件。'],
  'help.spi': ['SPI NOR flash', 'SPI NOR 闪存'],
  'help.spi.text': ['A small memory chip on the board that holds only the start-up program. Systems and files are on other storage.', '开发板上的一小块存储芯片，只存放启动程序。系统和文件在其他存储上。'],
  'help.sha': ['SHA-256', 'SHA-256'],
  'help.sha.text': ['A fingerprint of a file. The page compares it by itself, so a damaged download is never written.', '文件的“指纹”。页面会自动比较，损坏的下载内容不会被写入。'],

  'status.choose': ['Choose the Rockchip device in the browser prompt', '在浏览器弹窗中选择 Rockchip 设备'],
  'status.downloads': ['Waiting for the downloads', '正在等待下载'],
  'status.checking': ['Checking the download', '正在校验下载内容'],
  'status.loader': ['Sending the loader', '正在发送加载程序'],
  'status.again': ['Choose the board again', '再次选择开发板'],
  'status.writing': ['Writing to the {storage}', '正在写入{storage}'],
};

const STORE = 'lang';
let lang = (() => {
  try {
    const s = localStorage.getItem(STORE);
    if (s === 'en' || s === 'zh') return s;
  } catch (e) { /* no storage */ }
  const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en'];
  return /^zh\b/i.test(langs[0] || '') ? 'zh' : 'en';
})();

export function getLang() { return lang; }
export function locale() { return lang === 'zh' ? 'zh-CN' : 'en'; }

export function setLang(l, remember = true) {
  lang = l === 'zh' ? 'zh' : 'en';
  if (remember) { try { localStorage.setItem(STORE, lang); } catch (e) { /* no storage */ } }
  if (typeof document !== 'undefined') document.documentElement.lang = locale();
}

export function t(key, vars) {
  const m = M[key] || SHARED[key];
  let s = m ? m[lang === 'zh' ? 1 : 0] : key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (all, k) => (k in vars ? String(vars[k]) : all));
  return s;
}

// Chinese pages call the TaishanPi 泰山派, the name printed on it, with the
// Latin name once behind it, as Maskrom Studio does (shared/board-name.ts).
export function boardName(board) {
  return lang === 'zh' ? board.name.replace(/TaishanPi (\d[A-Z])/, '泰山派 $1 (TaishanPi $1)') : board.name;
}

export function L(en, zh) { return { en, zh }; }
export function tr(v) { return v == null || typeof v === 'string' ? v : (v[lang] ?? v.en); }

// Text of the elements marked data-i18n="key" (and aria-label of data-i18n-aria).
export function applyStatic(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.setAttribute('title', t(el.dataset.i18nTitle)); });
  document.title = t('page.title');
}

setLang(lang, false);
