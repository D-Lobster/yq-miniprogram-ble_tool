# YQ BLE Security Manager

## 1. Design rule

BLE pairing remains delegated to the phone operating system and its native BLE host/controller stack. The mini program does not implement SMP, choose Just Works / Passkey / Numeric Comparison, request a PIN, or manage link keys. Android can query the OS bond state through `wx.isBluetoothDevicePaired`; iOS has no equivalent mini-program query. The generic flow does not call `wx.makeBluetoothPair`: WeChat documents it as Android-only PIN-based pairing, and the current typings require a Base64 PIN. It is not a generic Just Works pairing trigger.

The same security manager is shared by V4 cards and V5 Device Profiles because both use the app-wide `CustomGattSession`.

## 2. Responsibility boundary

- Peripheral firmware decides when security is required and initiates SMP according to its GATT security policy.
- The phone OS performs the platform pairing UI and BLE security procedure.
- The mini program connects, discovers GATT, performs configured read/write/notify operations, and reports observable outcomes.
- A configured `pairing` control is an optional device application-layer command. It is not an SMP packet and is not a universal BLE pairing command.

## 3. Observable state dimensions

The manager tracks five independent dimensions:

| Dimension | States | Evidence |
|---|---|---|
| Pairing | not-started / requested / ready / success / failed / already-bonded | Application request and documented device responses |
| Link encryption | unknown / enabled / disabled / failed | Explicit peripheral BLE-stack encryption-change event, passed to `observeEncryptionChange()` |
| GATT security access | unknown / authentication-required / encryption-required / authorization-required / access-verified | Explicit ATT/GATT security error and successful retry of the same endpoint |
| Device Bonding | unknown / bonded / unbonded | Explicit device response such as `AT+BOND=SUCCESS`, `AT+BOND=1/0`, or `AT+STATUS=CONNECTED,BONDED/UNBONDED` |
| Phone OS Bonding | unknown / paired / not-paired / unsupported / query-failed | Android `wx.isBluetoothDevicePaired`; iOS is explicitly unsupported by the mini-program API |

Important distinctions:

- `AT+PAIR=READY` means the peripheral has opened its application-level pairing request. It is not SMP success.
- `AT+PAIR=SUCCESS` is a device-reported pairing result. It does not by itself prove that the device has durably stored Bonding information.
- `AT+BOND=SUCCESS` or `AT+BOND=1` is treated as explicit device confirmation that a bond record exists / was saved.
- Android `wx.isBluetoothDevicePaired` is queried separately from device-reported Bonding. A query error is not automatically treated as unpaired unless the platform error explicitly says the device is not paired.
- iOS pairing remains system-managed; the mini program cannot query the iOS system bond database through this API.
- A successful retry of a previously protected GATT endpoint verifies access to that endpoint. It does not expose the phone OS bond database and is not presented as a direct encryption-state callback.
- The mini program does not currently receive a portable native callback for negotiated link encryption state. `observeEncryptionChange()` is ready to accept an explicit peripheral-stack result, but it is not connected to a Notify string until the firmware event format is agreed. Until then, the UI correctly shows “未收到设备加密事件” rather than inventing an encryption result.

## 4. Device response parsing

When the profile's text receive decoder is configured for ASCII or UTF-8, each decoded Notify frame is passed to `bleSecurityManager.observeDeviceMessage()` before command-response matching.

Recognized responses:

| Device response | Mini program interpretation |
|---|---|
| `AT+PAIR=READY` | Pairing request is ready |
| `AT+PAIR=SUCCESS` | Device reports pairing success |
| `AT+PAIR=FAIL,...` | Device reports pairing failure; reason is retained |
| `AT+PAIR=BUSY` | Device pairing request is busy |
| `AT+PAIR=CANCELLED` | Device cancelled the application pairing request |
| `AT+PAIR=ALREADY_BONDED` | Device reports an existing bond |
| `AT+BOND=SUCCESS` | Device confirms Bonding save success |
| `AT+BOND=1` / `AT+BOND=0` | Device reports bond record present / absent |
| `AT+STATUS=CONNECTED,BONDED` / `UNBONDED` | Device reports current connection and bond status |

Unknown messages are ignored by the security manager and continue through the normal command-response / display pipeline.

The event parser does not create new device commands or assume an undocumented encryption event format.

## 5. GATT security error handling

- The manager observes failures from GATT Write, Read and Notify subscription.
- Native platform error text is retained in `BleError.rawMessage` for diagnosis.
- Only explicit ATT/GATT security evidence is classified. Generic WeChat error codes such as 10007 / 10008 are not interpreted as pairing failures.
- If a security requirement is recognized, the UI shows the required security category and asks the user to follow any OS prompt and retry manually.
- Control writes are never automatically retried after a security failure; commands may not be idempotent.
- Only a successful retry of the same Service / Characteristic endpoint records access verification.
- A fast Notify may arrive before the GATT write promise resolves. Pairing status is marked before the application request is written; a late transport failure must not overwrite a concrete device result.
- A failed pairing attempt can be retried. A request already reported READY / SUCCESS or an existing bond is not restarted.

## 6. UI behavior

The control page displays five compact rows:

1. Pairing status.
2. Link encryption status.
3. GATT protected-access status.
4. Device-side Bonding status.
5. Phone OS Bonding status (Android query; iOS system-managed / unavailable).

Security events are also written to the normal communication log and can be copied with the existing log-copy action. The pairing control is disabled while a request is in progress or after the device reports READY / SUCCESS / an existing bond; a failed attempt can be retried.

The panel only shows states supported by observed GATT errors or recognized device responses. It must not display pairing / encryption / Bonding success based only on a successful command write.

## 7. Main implementation

- `common/ble/ble-security-manager.ts`: security state model, device response parser, explicit peripheral encryption-result adapter, separate device / phone Bonding dimensions, ATT/GATT security error classifier and listeners.
- `common/ble/ble-system-pairing.ts`: Android OS bond query adapter; no generic `makeBluetoothPair` call without a configured known PIN.
- `common/ble/ble-errors.ts`: preserve native platform error message.
- `common/framework/gatt-session.ts`: observe Write / Read / Notify operation outcomes; shared by V4 and V5.
- `subpkg-custom/pages/control/index.ts`: route decoded text Notify frames to the security manager and map snapshots to UI labels.
- `subpkg-custom/pages/control/index.wxml` / `.scss`: compact pairing / access / Bonding status panel.
- `tests/ble-security-manager-regression.js`: device response, failure classification, event ordering and state-transition regression tests.
- `tests/ble-system-pairing-regression.js`: Android / iOS capability, positive bond result, explicit unpaired result and query-failure classification.

## 8. Device validation

1. Connect a device and confirm the security panel remains hidden until a security event or device bond-status response is observed.
2. Send the configured application pairing request and confirm `AT+PAIR=READY` updates pairing status to ready.
3. Confirm `AT+PAIR=SUCCESS` updates pairing only, without prematurely marking Bonding as complete.
4. Confirm `AT+BOND=SUCCESS` or `AT+BOND=1` marks the device-side bond record as present.
5. Confirm `AT+PAIR=FAIL,SMP_OR_FDB` is displayed as a device-reported pairing failure.
6. Once the firmware encryption-change event format is agreed, connect it to `observeEncryptionChange()` and confirm enabled / disabled / failed states are displayed.
7. Trigger an explicit protected GATT error, complete the OS-managed security flow, and manually retry the same endpoint. Confirm the UI reports access verified without claiming direct access to the OS bond database.
8. On Android, verify `wx.isBluetoothDevicePaired` reports an existing bond and does not confuse an API failure with an unpaired result. On iOS, verify the UI says the OS manages pairing and that the mini program does not claim to query the iOS bond database.
9. If a product later uses a fixed PIN and wants the mini program to submit it automatically, validate `wx.makeBluetoothPair` on Android with the configured Base64 PIN on real hardware. Do not call it for generic Just Works pairing.
