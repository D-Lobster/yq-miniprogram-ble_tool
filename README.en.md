# YQ BLE Tool

YQ BLE Tool is a WeChat Mini Program for configuring and debugging YQ Bluetooth Low Energy devices. It is built with TypeScript, WXML and WXSS, with a profile-driven architecture for reusable device configuration and control interfaces.

## Modules

- **BLE transport**: scanning, connection management, GATT service/characteristic discovery, reads, writes and notifications.
- **Device profile engine**: describes device capabilities, parameters and controls through device profiles.
- **Dynamic control UI**: renders reusable buttons, switches, sliders, selectors, color controls and metric cards from profile data.
- **Protocol and data processing**: text stream decoding, transaction handling, configuration rules and device data parsing.
- **OTA**: firmware update workflow components; actual support depends on the target device profile and firmware.
- **Device-specific tools**: TPMS, smart-ring and diagnostic workflows.

## Requirements

- WeChat Mini Program Developer Tools
- Node.js and npm
- TypeScript

## Local development

1. Clone the development branch:

   ```bash
   git clone -b feat/tpms-yq-config https://github.com/D-Lobster/yq-miniprogram-ble_tool.git
   cd yq-miniprogram-ble_tool
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Import the project root in WeChat Developer Tools.
4. Configure the Mini Program AppID for your own account. Machine-specific settings belong in `project.private.config.json`, which is excluded from Git.

## Tests

Run the regression suite from the project root:

```bash
npm test
npx tsc --noEmit -p tsconfig.json
```

After changing the AI configuration rules, also run:

```bash
npm run generate:ai-rules
npm run test:ai-rules
```

The tests cover BLE framework modules, device profiles, dynamic controls, configuration rules and OTA logic. Hardware-dependent behavior still requires validation on the target device.

## Repository layout

| Directory | Contents |
|---|---|
| `common/ble/` | BLE scanning, connection and GATT transport |
| `common/framework/` | device profiles, protocol, configuration and dynamic UI framework |
| `common/components/` | reusable control components |
| `pages/` | main package pages |
| `subpkg-custom/` | generic device control, profile, editor and import pages |
| `subpkg-tpms/` | TPMS-specific workflows |
| `subpkg-ring/` | smart-ring workflows |
| `subpkg-ota/` | OTA implementation |
| `subpkg-debug/` | diagnostic pages |
| `docs/` | protocol, architecture, AI configuration and UI docs; see the [documentation index](docs/README.md) |
| `scripts/` | maintenance scripts, including AI rule generation |
| `test-cards/` | device profile and test fixtures |
| `tests/` | regression tests |
| `design-prototype/` | historical UI prototypes; the V3 prototype is referenced by a visual regression test |

## Contributions

Please use feature branches and include regression tests for changes to BLE behavior, device profiles, protocol handling or OTA workflows. Hardware validation notes should identify the target device and firmware version.

## License

This project is licensed under the [ISC License](LICENSE).
