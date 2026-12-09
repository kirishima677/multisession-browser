# Linux版の利用と検証

Linux版はUbuntu LTSのGNOMEデスクトップ向けの試験対応です。x64（amd64）とarm64のdebを、対応するCPUのLinux環境で生成します。アプリの版数は0.7.4を維持しています。

## インストールと起動

CPUに合ったdebをダウンロードし、そのファイルがあるフォルダで実行します。x64の例です。

```sh
sudo apt install ./multisession-browser-0.7.4-linux-amd64.deb
multisession-browser
```

arm64ではファイル名の末尾が `linux-arm64.deb` になります。アプリ一覧から「Multisession Browser」を選んでも起動できます。通常ユーザーで利用してください。

Cookie・トークンの保存には、ログイン中のデスクトップから利用できる鍵管理サービスが必要です。Ubuntu GNOMEではGNOME Keyringを利用します。鍵管理がロック中・不在、または保護方式を確認できない場合は、画面に案内して一時セッションで起動します。OS側で鍵管理の確認・解除を済ませてからアプリを再起動してください。

保存先は通常 `~/.config/Multisession Browser` です。`XDG_CONFIG_HOME` を設定している環境では、その設定に従います。Macで作った暗号化ファイルをコピーしてログイン状態を引き継ぐ機能ではないため、Linux側でログインし直してください。CLIの起動フォルダもLinux上のパスを選択します。

## キー操作

キーの定義は `src/shortcuts.js` にまとめ、入力処理、アプリメニュー、画面内の表示で共有しています。

| 操作 | macOS | LinuxのWeb・API | LinuxのCLI |
| --- | --- | --- | --- |
| 新しいWebタブ | ⌘T | Ctrl+T | Ctrl+Shift+T |
| タブを閉じる | ⌘W | Ctrl+W | Ctrl+Shift+W |
| URL欄 | ⌘L | Ctrl+L | Ctrl+Lはシェルへ渡す |
| ページ内検索 | ⌘F | Ctrl+F | Ctrl+Fはシェルへ渡す |
| 新しいAPIタブ | ⌘⌥T | Ctrl+Shift+A | Ctrl+Shift+A |
| 新しいCLIタブ | ⌘⌥J | Ctrl+Shift+J | Ctrl+Shift+J |
| DevTools | ⌘⌥I | Ctrl+Shift+I | Ctrl+Shift+I |
| コピー | ⌘C | Ctrl+C | Ctrl+Shift+C |
| 貼り付け | ⌘V | Ctrl+V | Ctrl+Shift+V |

CLIではCtrl+C、Ctrl+D、Ctrl+R、Ctrl+L、Ctrl+P、Ctrl+F、Ctrl+Hなどをシェルへ渡します。CLIにフォーカスがある間は通常のメニューアクセラレーターによる横取りを止め、アプリ用の組み合わせを別途処理します。

## ソースから起動する

Node.js 24系とnpmを使用します。CLI用のnode-ptyをビルドするため、Linuxのコンパイラ、make、Pythonが必要です。

```sh
sudo apt install build-essential python3 pkg-config libgtk-3-0t64 libnss3 libgbm1 libasound2t64 libsecret-1-0 procps
npm ci
```

Ubuntu 24.04以降では、次のAppArmor設定も確認してから `npm start` を実行します。

依存部品のインストール処理の許可は、`package.json` の `allowScripts` に記載しています。node-ptyは使用するバージョンを指定して許可しています。依存部品を更新する際は、新しいバージョンの処理を確認して許可を更新します。[npmのインストール処理の管理](https://docs.npmjs.com/cli/commands/npm-install-scripts/)

Linuxのシェルは、実行可能な `SHELL` を優先し、利用できなければ `/bin/bash`、`/bin/sh` の順で選びます。プロセス管理とメモリ集計にはprocpsのpsを使用します。

### UbuntuでSUID sandboxのエラーが出る場合

`npm start` で `The SUID sandbox helper binary was found, but is not configured correctly` と表示される場合、UbuntuのAppArmorによるユーザー名前空間の制限が原因になることがあります。CIでは開発用のプロファイル、debではインストール時のプロファイルを用意しています。ソースから起動する場合も、このElectronの実行ファイルに限定して設定します。

`npm ci` の完了後、リポジトリのルートで次を実行してください。`sudo` は `/etc/apparmor.d/` への設定保存と読み込みに使用します。アプリ自体は通常ユーザーで起動します。

```sh
electron_executable="$(realpath node_modules/electron/dist/electron)"
sudo tee /etc/apparmor.d/msb-dev-electron >/dev/null <<EOF
abi <abi/4.0>,
include <tunables/global>
profile msb-dev-electron "$electron_executable" flags=(unconfined) {
  userns,
}
EOF
sudo apparmor_parser --replace /etc/apparmor.d/msb-dev-electron
npm start
```

この設定は指定したパスの実行ファイルにユーザー名前空間の利用を許可し、Chromium自身のsandboxを維持します。OS全体のAppArmor設定は変更しません。リポジトリを移動した場合は、新しい場所で設定し直してください。同じ場所で依存部品を再インストールした場合は設定が維持されます。

開発環境を削除して設定も不要になった場合は、次の順で解除できます。

```sh
sudo apparmor_parser --remove /etc/apparmor.d/msb-dev-electron
sudo rm /etc/apparmor.d/msb-dev-electron
```

この手順はChromium上流の[開発ビルド向けAppArmor設定](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md)に基づきます。実際のUbuntuデスクトップでの反映と起動は、利用する環境で確認してください。

## Dockerでテストする

MacからもLinux用の依存部品を用意できます。Macの `node_modules` や、普段のアプリデータはコンテナに持ち込みません。ビルド用の入力は `.dockerignore` でソース・テスト等に限定しています。

```sh
docker build -t multisession-browser-linux -f scripts/linux/Dockerfile .
docker run --rm --init --network none --shm-size=1g --security-opt seccomp=unconfined multisession-browser-linux
```

ビルド基準はUbuntu 24.04です。`--build-arg UBUNTU_VERSION=26.04` で別のUbuntu環境を作れます。CPUを指定する場合はビルド・実行の両方に `--platform linux/amd64` または `--platform linux/arm64` を指定します。

検証はコンテナ内の通常ユーザーで、使い捨てのD-Bus・鍵管理・Xvfb・Openboxと、一時プロファイルを使用します。鍵管理のパスワードはテスト専用の固定値で、実ユーザーの鍵管理には接続しません。テスト時のネットワークはローカルのHTTPサーバーだけを使います。

コンテナのseccomp指定は、Chromium自身の保護に必要なユーザー名前空間をテスト環境で利用するためのものです。アプリのrenderer sandboxは有効にしています。配布アプリを `--no-sandbox` で起動したり、ホストOS全体の制限を解除したりする手順は含めていません。

PlaywrightのElectronローダーは既定で `password-store=basic` とモックのキーチェーンを指定します。Linuxのソーステストでは `test/helpers/linux-entry.js` で実際のSecret Serviceを選択し、保存・再起動・サービス不在時の挙動を確認します。画面キャプチャはXvfbで利用できる取得方式を選択しています。

## debを生成する

Linux環境では次のコマンドを使います。

```sh
npm run pack:linux
npm run dist:linux
```

Macから直接Linux用のネイティブ部品を生成する方法は対象外です。Dockerで作る場合は、先ほどのイメージを使用します。

```sh
package_container=$(docker create multisession-browser-linux npm run dist:linux)
docker start -a "$package_container"
mkdir -p dist/linux-support
docker cp "$package_container:/work/dist/." dist/linux-support/
docker rm "$package_container"
```

ビルド用イメージにはfpmを用意し、`USE_SYSTEM_FPM=true` を設定しています。ネイティブLinuxで生成する場合も、対象CPUで利用できるfpmを用意してください。Linux向けコマンドではElectron用にネイティブ依存を再ビルドし、インストール済みの同一CPUのElectron実行ファイルを使用します。

生成後にCookie暗号化のfuseを実際のLinux実行ファイルへ設定します。debには依存パッケージ、デスクトップエントリー、アイコンを含めます。UbuntuのAppArmor用プロファイルとインストール後処理は、使用中のelectron-builderに付属する処理を利用します。

## インストールしたアプリの確認

生成したdebを検証用のUbuntuへインストールした後、鍵管理を使えるデスクトップ上で次を実行できます。

```sh
node scripts/linux/smoke-installed.js '/opt/Multisession Browser/multisession-browser'
```

Xvfb等を含む検証用イメージ内では次を使用します。

```sh
bash scripts/linux/test-session.sh --installed '/opt/Multisession Browser/multisession-browser'
```

この確認はPlaywrightのElectronローダーを使用せず、インストール済みのアプリを直接起動します。一時プロファイルとローカルHTTPサーバーを使用し、OSの鍵管理、Cookieの暗号化、ページ表示、JavaScript一覧、CLI、rendererのLinux sandbox、終了処理を確認します。起動した確認用アプリとデータは終了時に片付けます。

Mac上でx64をQEMUエミュレーションする場合、ゲストCPU用のseccompフィルターを検証できません。`--installed` のコマンド末尾に `--emulated` を付けると、この制約を明示した結果を出力して機能確認できます。アプリの起動オプションは変更しません。実機とCIではこの指定を付けず、seccompも必須として確認します。

GitHub Actionsの `.github/workflows/linux.yml` には、Ubuntu x64でソースの操作テスト、deb生成、インストール後の確認を行う処理を用意しています。ネイティブのx64でseccompまで検証するためのものです。UbuntuのAppArmorが有効な場合、開発用Electronの実行ファイルに限定した一時プロファイルで名前空間を許可し、確認後に削除します。OS全体の制限は解除しません。インストール済みアプリには、debに付属するAppArmor用の処理を利用します。

## 検証記録 2026年12月6日

| 環境 | ソースの操作テスト | debをインストールした確認 |
| --- | --- | --- |
| macOS arm64 | 32成功、Linux固有2件スキップ | Macの生成アプリは今回の対象外 |
| Ubuntu 24.04 arm64 | 33成功、旧Linux版がない移行テスト1件スキップ | Cookie暗号化、JS一覧、CLI、renderer seccompを確認 |
| Ubuntu 24.04 x64 | 33成功、旧Linux版がない移行テスト1件スキップ | エミュレーションで機能確認。ネイティブseccompは未確認 |
| Ubuntu 26.04 arm64 | 全操作テストは未実施 | 24.04で生成したdebで、暗号化・JS一覧・CLI・renderer seccompを確認 |

単体テストは各CPUのLinuxとMacで53件が成功しました。Linux環境はMac上のDockerで、x64はエミュレーションです。鍵管理は実際のGNOME KeyringとD-Busを使用しています。今回追加したGitHub Actionsは、ブランチをpushして実行するまで未検証です。

## 鍵管理の判定と更新時の注意

Electron 45.4.1の非同期safeStorageでは、APIの利用可否だけで安全な保存先の利用を判断できません。Linux向けの `src/os-storage.js` では、確認用の固定文字列の暗号化・復号を行い、実際の暗号化経路を調べます。トークン・履歴・ブックマークの読み書きも、この窓口を通します。

現在はChromium 156のSecret Service/KWalletに対応する `v11` を許可します。固定鍵の `v10`、未検証のSecret Portalの `v12`、その他の未知の形式は許可せず、一時利用に切り替えます。この判断はElectronの内部形式に依存するため、Electronを更新する際は上流の定義と実際の生成物を再検証してください。[Secret Serviceの定義](https://github.com/chromium/chromium/blob/156.0.8078.100/components/os_crypt/async/browser/freedesktop_secret_key_provider.cc)、[固定鍵の定義](https://github.com/chromium/chromium/blob/156.0.8078.100/components/os_crypt/async/browser/posix_key_provider.cc)、[Secret Portalの定義](https://github.com/chromium/chromium/blob/156.0.8078.100/components/os_crypt/async/browser/secret_portal_key_provider.h)

この変更はLinuxの保存経路の確認を追加するものです。保留中の平文トークンの保持期間の変更は含みません。

## デスクトップ実機で確認する項目

Xvfbでの自動確認に加え、利用するデスクトップでは次を確認してください。

- Wayland・XWaylandでの日本語入力、タブのドラッグ・分割、ポップアップのフォーカス。
- OSログイン時の鍵管理の自動解除と、ロック中の確認画面。
- アプリ一覧・Dockのアイコンと、ウィンドウの閉じる・最小化・最大化。
- AppArmorが有効な実機でのインストール後処理と通常起動。
- 実際のプリンターへの印刷と、GPU・動画再生の互換性。

AppImage、Flatpak、Snap、他のディストリビューション、Windowsは、この試験対応の対象には含めていません。
