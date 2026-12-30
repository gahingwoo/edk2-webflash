// What this page can write on each board.
//
// Every write is "rkdeveloptool wl <lba> <file>" through the board's
// `loader`: rk3576_spl_loader.bin selects the SPI NOR on the ROCK 4D and the
// eMMC on the CM5-IO and the TaishanPi 3M; rk356x_spl_loader_v1.21.113.bin
// (rkbin, RK3568MINIALL.ini) the eMMC on the TaishanPi 1M;
// rk3588_spl_loader_v1.16.113.bin (rkbin f02d10e, RK3588MINIALL.ini, Rockchip's
// licence in rkbin's LICENSE) the eMMC on the TaishanPi 4M. v1.19.113 of that
// one does not run on the 4M. `usb` is the USB ID
// the board shows in MaskROM and in loader mode; the device prompt lists only
// that one.
//
// A target with `slice` writes only part of the image file: `slice` is
// [first byte, end byte) of the file and `lba` is where that part belongs on
// the storage. Without an end byte it goes to the end of the file. The numbers
// come from edk2-rk3576's docs/FLASHING.md, or from the board's own comment.
//
// A target with `image` is a UEFI image of edk2-rk3576. Which file that is
// depends on the release channel chosen on the page: withImage() puts the
// file, version and checksum from firmware.json in. The others are files of
// this site and are the same in every channel. A board with `source` has its
// firmware in another repository, without channels: its image is the one of
// firmware.json "boards".
//
// Wording is L(English, Chinese); the page shows it with tr().
import { L } from './i18n.js?v=WASM_HASH';

const SECTOR = 512;
const MIB = 1024 * 1024;

// The eMMC layout edk2-rk3576 builds for the CM5-IO and the TaishanPi 3M:
// the SPL from sector 64, the FIT image from sector 16384, and inside the
// FIT, last, the 192 KiB "nvdata" slot that holds the saved UEFI settings.
// The image carries that slot empty (all 0xFF); the board fills it on its
// first boot. A write that keeps the settings stops where the slot starts.
// flash.js checks this against the FIT in the downloaded image, whichever
// channel it comes from.
const FIT_LBA = 16384;
const NVDATA_LBA = 43648;
const KEEP_SETTINGS = { fitLba: FIT_LBA, nvdataLba: NVDATA_LBA };

// The TaishanPi 1M image of quartz64_uefi (its Makefile, target sdcard): a
// 16 MiB GPT image, the idblock from sector 64, the FIT from sector 20480 in
// the "uboot" partition, which ends before sector 30720. The FIT image
// "uboot" is the 2 MiB UEFI firmware volume at 1 MiB into the FIT, sector
// 22528; its last 128 KiB, from 0x1e0000, hold the UEFI settings
// (Rk356x.fdf), which the firmware writes back to the eMMC at that place:
// sectors 26368 to 26623. A write that keeps the settings is sectors 64 to
// 26367. In the release builds everything else in the FIT comes before the
// settings; a build whose mkimage puts ATF, OP-TEE and the DTB after them
// also gets the sectors those use. flash.js reads this from the FIT in the
// downloaded image.
const TSPI1M_VARS_LBA = 26368;
const TSPI1M_KEEP = { fitLba: 20480, fitEndLba: 30720, fd: 'uboot', varsOffset: 0x1e0000, varsSize: 0x20000 };

const RK3576 = { loader: 'rk3576_spl_loader.bin', usb: { vendorId: 0x2207, productId: 0x350e } };
const RK3566 = { loader: 'rk356x_spl_loader_v1.21.113.bin', usb: { vendorId: 0x2207, productId: 0x350a } };
const RK3588 = { loader: 'rk3588_spl_loader_v1.16.113.bin', usb: { vendorId: 0x2207, productId: 0x350b } };

// The first sector after the partition table (GPT: sectors 0 to 33). The image of
// edk2-rk3588 is the whole firmware from there on: idblock from sector 64, FIT
// from sector 2048. It ends before its UEFI settings, sectors 15872 to 16255.
// rk3588.js checks all of that in the image, and the table on the board.
const RK3588_KEEP_LBA = 34;

const BUTTON_STEPS = [
  L('Unplug the board from power.', '断开开发板电源。'),
  L('Hold the MaskROM button and plug the USB-C cable into this computer.', '按住 MaskROM 按键，把 USB-C 数据线插到这台电脑。'),
  L('Release the button.', '松开按键。'),
];

// The ROCK 4D's USB-C port only supplies power (its data pins are not
// connected); the download port is the USB-A port wired to the SoC's OTG
// controller, with a USB-A to USB-A cable.
const ROCK4D_STEPS = [
  L('Unplug the board from power.', '断开开发板电源。'),
  L('Connect a USB-A to USB-A cable from the board\'s upper USB 3.0 USB-A port to this computer. The USB-C port only supplies power.',
    '用 USB-A 转 USB-A 数据线把开发板上方的 USB 3.0 USB-A 口连接到这台电脑。USB-C 口只用于供电。'),
  L('Hold the MaskROM button and plug in the power supply on USB-C.', '按住 MaskROM 按键，在 USB-C 口接上电源。'),
  L('Release the button.', '松开按键。'),
];

const SPI = L('SPI NOR flash', 'SPI NOR 闪存');
const EMMC = L('eMMC', 'eMMC');

const UEFI_WHOLE = L('UEFI firmware, whole image', 'UEFI 固件，完整镜像');
const UEFI_KEEP = L('UEFI firmware, keep the partitions', 'UEFI 固件，保留分区');
const KEEP_NOTE = L('For an eMMC that already has this firmware and a system on it. Only the firmware is written.',
  '用于已装有此固件和系统的 eMMC。只写入固件。');

export const BOARDS = [
  {
    id: 'rock4d',
    name: 'Radxa ROCK 4D',
    soc: 'RK3576', ...RK3576,
    storage: SPI,
    storageBytes: 16 * MIB,
    maskrom: ROCK4D_STEPS,
    targets: [
      {
        id: 'uefi', label: L('UEFI firmware', 'UEFI 固件'), image: 'rock4d', file: 'rock4d-spi-edk2.img', lba: 0,
        note: L('The edk2-rk3576 image for the SPI NOR flash. Linux and Windows 11 both start from it; Windows needs release 0.5.0 or later.',
          '用于 SPI NOR 闪存的 edk2-rk3576 镜像。Linux 和 Windows 11 都能从它启动；Windows 需要 0.5.0 或更新的正式版。'),
        erases: L('The whole SPI NOR flash is rewritten. Disks are not touched.', '整个 SPI NOR 闪存会被重写。不会改动磁盘。'),
        done: L('The board restarts into UEFI.', '开发板重启进入 UEFI。'),
      },
      {
        id: 'uboot', label: L('Mainline U-Boot', '主线 U-Boot'), file: 'rock4d-spi-uboot.img', lba: 0,
        note: L('U-Boot instead of UEFI, to go back or to boot systems that need it.', '用 U-Boot 代替 UEFI，用于回退或启动需要 U-Boot 的系统。'),
        erases: L('The whole SPI NOR flash is rewritten. Disks are not touched.', '整个 SPI NOR 闪存会被重写。不会改动磁盘。'),
        done: L('The board restarts into U-Boot.', '开发板重启进入 U-Boot。'),
      },
    ],
  },
  {
    id: 'cm5io',
    name: 'ArmSoM CM5-IO',
    soc: 'RK3576', ...RK3576,
    storage: EMMC,
    maskrom: BUTTON_STEPS,
    targets: [
      {
        id: 'uefi', label: UEFI_WHOLE, image: 'cm5io', file: 'cm5io-emmc-edk2.img', lba: 0,
        note: L('For an empty eMMC, or one you want to start again.', '用于空的 eMMC，或想从头开始的 eMMC。'),
        erases: L('The partition table and the first 32 MiB of the eMMC are replaced. A system installed on the eMMC is lost.',
          'eMMC 的分区表和前 32 MiB 会被替换。装在 eMMC 上的系统会丢失。'),
        done: L('The board restarts into UEFI from the eMMC.', '开发板从 eMMC 重启进入 UEFI。'),
      },
      {
        id: 'uefi-keep', label: UEFI_KEEP, image: 'cm5io', file: 'cm5io-emmc-edk2.img',
        slice: [64 * SECTOR, NVDATA_LBA * SECTOR], lba: 64, keepsSettings: KEEP_SETTINGS,
        note: KEEP_NOTE,
        erases: L('The firmware, from sector 64, is rewritten. The partition table, the other partitions and the saved UEFI settings stay. Use this only on an eMMC that was set up with the whole image before.',
          '从扇区 64 开始的固件会被重写。分区表、其他分区和已保存的 UEFI 设置保持不变。仅用于之前用完整镜像装过的 eMMC。'),
        done: L('The board restarts into the new firmware.', '开发板重启进入新固件。'),
      },
      {
        id: 'uboot', label: L('Mainline U-Boot', '主线 U-Boot'), file: 'cm5io-sdcard-uboot.img', lba: 0,
        note: L('U-Boot instead of UEFI.', '用 U-Boot 代替 UEFI。'),
        erases: L('The partition table and the first 16 MiB of the eMMC are replaced.', 'eMMC 的分区表和前 16 MiB 会被替换。'),
        done: L('The board restarts into U-Boot from the eMMC.', '开发板从 eMMC 重启进入 U-Boot。'),
      },
    ],
  },
  {
    id: 'tspi3m',
    name: 'JLCLab (LCKFB) TaishanPi 3M',
    soc: 'RK3576', ...RK3576,
    storage: EMMC,
    maskrom: [
      L('This board has no MaskROM button. Power it off and connect the USB-C port marked OTG+DP to this computer.',
        '这块开发板没有 MaskROM 按键。断电后把标有 OTG+DP 的 USB-C 口连接到这台电脑。'),
      L('Short the two pads marked MSK, under the RK3576 silkscreen, and power the board on.',
        '短接 RK3576 丝印下方标有 MSK 的两个焊盘，然后给开发板上电。'),
    ],
    maskromNote: L('A board that already runs this firmware gets there without the pads: press F4 during the boot countdown.',
      '已经运行此固件的开发板不需要短接焊盘：在启动倒计时期间按 F4 即可。'),
    maskromLink: {
      text: L('Photo of the MSK pads', 'MSK 焊盘照片'),
      href: 'tspi3m-msk-pads.png',
    },
    targets: [
      {
        id: 'uefi', label: UEFI_WHOLE, image: 'tspi3m', file: 'tspi3m-emmc-edk2.img', lba: 0,
        note: L('For the first installation. This is the layout Windows is installed on.', '用于首次安装。Windows 就安装在这种布局上。'),
        erases: L('The partition table and the first 32 MiB of the eMMC are replaced. A system installed on the eMMC is lost, including the stock one.',
          'eMMC 的分区表和前 32 MiB 会被替换。装在 eMMC 上的系统会丢失，包括出厂系统。'),
        done: L('Power the board off and on. It starts UEFI from the eMMC.', '给开发板断电再上电。它会从 eMMC 启动 UEFI。'),
      },
      {
        id: 'uefi-keep', label: UEFI_KEEP, image: 'tspi3m', file: 'tspi3m-emmc-edk2.img',
        slice: [64 * SECTOR, NVDATA_LBA * SECTOR], lba: 64, keepsSettings: KEEP_SETTINGS,
        note: KEEP_NOTE,
        erases: L('The firmware, from sector 64, is rewritten. The partition table, the installed system and the saved UEFI settings stay. Use this only on an eMMC that was set up with the whole image before.',
          '从扇区 64 开始的固件会被重写。分区表、已安装的系统和已保存的 UEFI 设置保持不变。仅用于之前用完整镜像装过的 eMMC。'),
        done: L('Power the board off and on. It starts the new firmware.', '给开发板断电再上电。它会启动新固件。'),
      },
    ],
  },
  {
    id: 'tspi1m',
    name: 'JLCLab (LCKFB) TaishanPi 1M',
    soc: 'RK3566', ...RK3566,
    storage: EMMC,
    // Firmware from quartz64_uefi, not edk2-rk3576; no Windows.
    source: { repo: 'gahingwoo/quartz64_uefi', name: 'quartz64_uefi' },
    windows: false,
    maskrom: [
      L('Power the board off and connect its USB-C port to this computer.', '断开开发板电源，把它的 USB-C 口连接到这台电脑。'),
      L('Short the GND and MSK pads below the micro HDMI port and power the board on.', '短接 Micro HDMI 口下方的 GND 和 MSK 焊盘，然后给开发板上电。'),
    ],
    maskromNote: L('A board that already runs this firmware gets there without the pads: choose "Reset to MaskROM" in the Boot Manager. If MaskROM was left waiting for a long time and the loader is not accepted, power the board off and enter MaskROM again.',
      '已经运行此固件的开发板不需要短接焊盘：在启动管理器中选择“Reset to MaskROM”。如果 MaskROM 等待太久、加载程序发送失败，请断电后重新进入 MaskROM。'),
    targets: [
      {
        id: 'uefi', label: UEFI_WHOLE, image: 'tspi1m', file: 'tspi1m-emmc-edk2.img', lba: 0,
        note: L('For the first installation, or an eMMC you want to start again.', '用于首次安装，或想从头开始的 eMMC。'),
        erases: L('The partition table and the first 16 MiB of the eMMC are replaced. A system installed on the eMMC is lost, including the stock one.',
          'eMMC 的分区表和前 16 MiB 会被替换。装在 eMMC 上的系统会丢失，包括出厂系统。'),
        done: L('The board restarts into UEFI from the eMMC.', '开发板从 eMMC 重启进入 UEFI。'),
      },
      {
        id: 'uefi-keep', label: UEFI_KEEP, image: 'tspi1m', file: 'tspi1m-emmc-edk2.img',
        slice: [64 * SECTOR, TSPI1M_VARS_LBA * SECTOR], lba: 64, keepsSettings: TSPI1M_KEEP,
        note: KEEP_NOTE,
        erases: L('Sectors 64 to 26367 of the eMMC, the firmware, are rewritten, and the part of the firmware an image puts after the UEFI settings, if any. The partition table, the other partitions and the saved UEFI settings stay. Use this only on an eMMC that was set up with the whole image before.',
          'eMMC 的扇区 64 到 26367（固件）会被重写；如果镜像把部分固件放在 UEFI 设置之后，这部分也会被重写。分区表、其他分区和已保存的 UEFI 设置保持不变。仅用于之前用完整镜像装过的 eMMC。'),
        done: L('The board restarts into the new firmware.', '开发板重启进入新固件。'),
      },
    ],
  },
  {
    id: 'tspi4m',
    name: 'JLCLab (LCKFB) TaishanPi 4M',
    soc: 'RK3588', ...RK3588,
    storage: EMMC,
    // Firmware from edk2-rk3588. `device` is what its FIT calls this board.
    source: { repo: 'gahingwoo/edk2-rk3588', name: 'edk2-rk3588', releases: 'releases/latest' },
    layout: 'rk3588', device: 'tspi-4m',
    maskrom: [
      L('Power the board and connect its USB-C port marked OTG to this computer.', '给开发板通电，用数据线把标有 OTG 的 USB-C 口连接到这台电脑。'),
      L('Hold the MSK button, press the RST button once, and release MSK after about two seconds.', '按住 MSK 按键，按一下 RST 按键，大约两秒后松开 MSK。'),
    ],
    maskromNote: L('The buttons are on the bottom edge: RST, REC, MSK and PWR.', '按键在板子下边缘：RST、REC、MSK 和 PWR。'),
    maskromLink: {
      text: L('MaskROM mode on the TaishanPi 4M', 'TaishanPi 4M 的 MaskROM 模式'),
      href: L('https://jlclab-io.github.io/docs/taishanpi-4m/getting-started/maskrom#maskrom-mode', 'https://jlclab-io.github.io/docs/zh/taishanpi-4m/getting-started/maskrom#maskrom-mode'),
    },
    targets: [
      {
        id: 'uefi', label: UEFI_WHOLE, image: 'tspi4m', file: 'tspi4m-emmc-edk2.img', lba: 0,
        note: L('For the first installation, or an eMMC you want to start again.', '用于首次安装，或想从头开始的 eMMC。'),
        erases: L('The partition table and the firmware, about the first 7 MiB of the eMMC, are replaced. A system installed on the eMMC is lost: the stock one, Armbian or Windows. UEFI settings this firmware saved before stay.',
          'eMMC 的分区表和固件（大约前 7 MiB）会被替换。装在 eMMC 上的系统会丢失，包括出厂系统、Armbian 和 Windows。此固件之前保存的 UEFI 设置保持不变。'),
        done: L('The board restarts into UEFI from the eMMC.', '开发板从 eMMC 重启进入 UEFI。'),
      },
      {
        id: 'uefi-keep', label: L('UEFI firmware, keep the partition table', 'UEFI 固件，保留分区表'), image: 'tspi4m', file: 'tspi4m-emmc-edk2.img',
        slice: [RK3588_KEEP_LBA * SECTOR], lba: RK3588_KEEP_LBA,
        note: L('For an eMMC that already has this firmware, with or without a system. Only the firmware is written.', '用于已装有此固件的 eMMC，有没有系统都可以。只写入固件。'),
        erases: L('The firmware is rewritten, from sector 34 to the end of the image. The partition table, the installed systems and the saved UEFI settings stay. The eMMC is read first, and nothing is written if it was not set up with the whole image before.',
          '从扇区 34 到镜像末尾的固件会被重写。分区表、已安装的系统和已保存的 UEFI 设置保持不变。写入前会先读取 eMMC，如果之前没有用完整镜像装过，则不会写入任何内容。'),
        done: L('The board restarts into the new firmware.', '开发板重启进入新固件。'),
      },
    ],
  },
];

// A file from the user's computer: written whole, from sector 0.
export function customTarget(file) {
  return {
    id: 'custom', label: L('A file from this computer', '这台电脑上的文件'), blob: file, fileName: file.name, lba: 0,
    erases: L('The file is written from sector 0, over whatever is there. An image made for another board or another storage leaves this one unable to start until it is written again from MaskROM.',
      '文件从扇区 0 开始写入，覆盖原有内容。为其他开发板或其他存储制作的镜像会让这块开发板无法启动，直到再次通过 MaskROM 写入。'),
    done: L('The file is written and the board restarts.', '文件已写入，开发板重启。'),
  };
}

// The UEFI image a channel of firmware.json has for a board:
// { version, file, size, sha256 }, or null. A board with its own repository
// has the same image in every channel, from firmware.json "boards".
export function channelImage(versions, channel, boardId) {
  const own = versions?.boards?.[boardId];
  if (own) return own.image || null;
  return versions?.channels?.[channel]?.images?.[boardId] || null;
}

// A UEFI target with the file of one channel's image put in: the file to
// fetch, its version and the SHA-256 the download must have. The slice, the
// sector and the settings check stay those of the target, so a write that
// keeps the settings stops at the settings slot in every channel.
export function withImage(target, image, channel) {
  if (!target.image) return target;
  if (!image) return null;
  return { ...target, file: image.file, version: image.version, sha256: image.sha256, size: image.size, channel };
}

export function boardById(id) {
  return BOARDS.find((b) => b.id === id);
}
