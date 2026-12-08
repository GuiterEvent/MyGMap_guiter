# MyGMap (Google 我的地圖行動編輯器)

**MyGMap** 是一款專為 Android 手機打造的 **「Google 我的地圖 (Google My Maps)」原生行動編輯器**。
由於 Google 官方已下架 Android 版 My Maps App，且手機瀏覽器開啟桌面版編輯器 (`https://www.google.com/maps/d/`) 時會有左側圖層面板遮擋超過 60% 畫面、頂部工具列按鈕僅 `24px` 難以點擊、無法一鍵打卡目前 GPS 座標等痛點，本專案透過 **Jetpack Compose + 動態 User-Agent WebView + 模組化 CSS/JS 注入 + Android 原生工具列與高精準度 GPS 自動化狀態機**，實現 **100% 雲端零時差同步** 的單手行動編輯體驗。

---

## ✨ 核心功能亮點

1. **🔐 突破 Google OAuth `403 disallowed_useragent` 限制與登入持久化**
   - 智慧識別 `accounts.google.com` 登入流程與 `google.com/maps/d` 編輯流程，動態切換淨化版 Chrome UA 與完整桌面版 Chrome UA。
   - 支援第一方與第三方 Cookie 即時 `flush()` 寫入磁碟，登入一次即可長久保持工作階段。
2. **🛡️ POI 防誤移雙重防護（預設 🔒 閱讀模式 ↔ ✏️ 編輯模式 ＋ 誤移即時復原）**
   - 從地圖列表點進地圖時**預設進入官方唯讀 `🔒 閱讀模式 (/maps/d/viewer)`**，所有 POI 100% 物理不可拖曳，避免滑地圖時誤移標記。
   - 點擊頂部可互動膠囊 **`🔒 閱讀模式` ↔ `✏️ 編輯模式`** 即可一鍵無損切換（自動保留 `mid`、中心座標 `ll` 與縮放 `z`）。
   - 編輯模式下若偵測到非刻意編輯動作（如誤拖動 POI），頂部立即彈出 **「⚠️ 偵測到標記可能被移動或修改 — [↩️ 立即復原]」** 警示橫幅一鍵還原。
3. **🗂️ 左側圖層面板抽屜化 & 原生單手底部工具列 (`BottomActionBar`)**
   - 同時相容編輯頁 (`#featurelist-pane`) 與閱讀頁 (`#legendPanel`)，預設收合為滑出式抽屜，釋放 **100% 全螢幕地圖視野**；閱讀模式抽屜自動精簡頂部冗餘頭像／瀏覽次數區塊並統一 Google 藍白底清爽配色，展開抽屜時自動隱藏右下角 FAB 防遮擋。
   - 底部提供 `48dp+` 大尺寸原生按鈕：**🗂️ 圖層**、**🔍 搜尋**、**📌 插針**、**🏠 列表**、**⚙️ 模式**；點選 POI 零閃跳彈出原生 Material 3 底部快捷卡 (`SelectedPinBottomCard`) 與原生編輯對話框 (`EditPinDialog`)，關閉時無原網頁卡片滑出殘影。
4. **📍 殺手級功能：一鍵新增目前 GPS 位置（全自動打卡狀態機）**
   - 編輯模式下點擊右下方懸浮按鈕 **「📍 標記目前位置」**（閱讀模式自動隱藏以保持清爽視野），透過 `FusedLocationProviderClient` 與原生 `LocationManager` 雙重備援取得高精準度經緯度。
   - 輸入自訂「地點名稱」與「備註說明」後，由 `MutationObserver` 自動執行 **Step 1 確認圖層並搜尋座標 ➔ Step 2 自動點擊「新增至地圖」➔ Step 3 自動填入氣泡窗標題與備註並點擊儲存**（附帶剪貼簿自動複製保底機制）。
5. **🗺️ 一鍵跳轉官方 Google Maps App 導航 / 查看街景 / 載入雲端地圖**
   - 自動從目前網址提取 `mid`（地圖 ID）與 `ll`（地圖中心），或優先採用氣泡窗官方 `placeUrl` 與高精準 `!3d!4d` 座標，直接喚起手機內的官方 **Google Maps App (`com.google.android.apps.maps`)** 執行路線導航、查看 360° 街景或載入雲端圖資（未安裝時自動降級以外部瀏覽器開啟）。
6. **📥 支援 KML / KMZ 匯出與系統 `DownloadManager` 下載**
   - 完整實作 `WebView.setDownloadListener`，同步帶入 `CookieManager` 認證 Cookie 與 `User-Agent`，自動解析 `Content-Disposition` 檔名（支援 UTF-8 中文檔名，預設副檔名為 `.kmz` 或 `.kml`），將圖資匯出儲存至手機系統 `Downloads`（下載）資料夾。
7. **🖥️ 原生排版逃生門 (CSS Bypass) & 🎯 開發者 DOM 探測工具**
   - 當開啟官方共用設定或匯入對話框時，可隨時一鍵切換回「🖥️ 原始桌面排版」。
   - 內建「🔍 DOM 探測除錯模式」，點擊網頁任意元素即可檢視並複製其推薦 CSS Selector 與完整屬性 JSON。

---

## 🛠️ 如何編譯 APK（支援 Windows 一鍵純開源編譯腳本 `build.bat`）

### ⚠️ 100% 開源免費工具鏈合規聲明 (Open-Source Toolchain Compliance)
本專案建置流程嚴格遵循 **100% 開源免費且可商用授權規範**，**絕不依賴或使用任何受商業授權限制之軟體工具**：
- **🚫 嚴禁使用 Oracle JDK**：`build.bat` 內建 `<JAVA_HOME>\release` 發行商 (`IMPLEMENTOR`) 檢核與路徑掃描機制，主動攔截並拒絕受 Oracle Commercial License / NFTC 限制之 `Oracle Corporation` JDK（如 `C:\Program Files\Java\jdk-*` 或 `C:\ProgramData\Oracle\Java\javapath`）。
- **✅ 僅限使用 GPLv2 + Classpath Exception 開源授權之 OpenJDK**：
  - **Eclipse Temurin (Adoptium OpenJDK)**
  - **Microsoft Build of OpenJDK**
  - **Amazon Corretto OpenJDK**
  - **Azul Zulu Community OpenJDK**
  - **BellSoft Liberica OpenJDK**
  - 若本機未安裝上述開源 OpenJDK，`build.bat` 支援自動從 **Eclipse Adoptium 官方開源 API** 下載免安裝版 Temurin OpenJDK 17 至專案 `.toolchain\jdk-17` 目錄。
- **✅ 純開源建置工具**：全程使用 **Apache License 2.0** 開源授權之 **Gradle Wrapper (`gradlew.bat`)** 與開源 Android SDK Build-Tools 進行命令列建置。

---

### 方法一：使用 Windows 一鍵純開源自動編譯腳本 (`build.bat`)【推薦】

在專案根目錄下直接雙擊執行 `build.bat`，或在終端機 (CMD / PowerShell) 執行：

```bat
:: 預設一鍵編譯 Debug APK，自動進版並複製至 dist\（同時產出最新覆蓋版與帶版號封存版）並開啟檔案總管定位
build.bat

:: 編譯 Debug APK 但不自動彈出檔案總管視窗（適合 CI / 自動化環境）
build.bat --no-explorer

:: 本次編譯不自動遞增版本號（沿用 version.properties 目前版號）
build.bat --no-bump

:: 同時執行單元測試與編譯 Debug APK
build.bat check

:: 僅執行單元測試 (testDebugUnitTest，不進版)
build.bat test

:: 編譯 Release APK（複製至 dist\MyGMap-release.apk 與帶版號封存版）
build.bat release

:: 強制從 Eclipse Adoptium 官方開源 API 自動下載免安裝 OpenJDK 17 至 .toolchain\jdk-17
build.bat --bootstrap-jdk
```

#### 🔢 自動進版與版本號管理 (`version.properties`)
- **集中管理版本號**：版本號集中管理於專案根目錄的 `version.properties`（包含 `VERSION_MAJOR`、`VERSION_MINOR`、`VERSION_PATCH`、`VERSION_CODE`），由 `app/build.gradle.kts` 讀取並寫入 APK 的 `versionName`、`versionCode` 與 `BuildConfig`。
- **編譯成功才進版（不跳號）**：執行 `build.bat`（預設 `debug`、`release` 或 `check`）時，腳本會自動計算下一版號（`PATCH + 1`、`VERSION_CODE + 1`）寫入本次建置的 APK，且**只有在編譯成功並確認產出 APK 後**才會更新 `version.properties`（編譯失敗、僅執行 `build.bat test` / `clean` 或加上 `--no-bump` 時都不會跳號）。
- **手動升主／次版號**：若需手動升主版號或次版號（如 `1.0.x` ➔ `1.1.0` 或 `2.0.0`），直接修改 `version.properties` 即可。
- **App 內查看版本號**：可於 App 內點擊底部 **「⚙️ 模式」** 選單最下方查看目前安裝的 `版本：v<versionName> (<versionCode>)`。

#### 📦 APK 產出路徑一覽
編譯成功後，`build.bat` 會於終端機清楚印出工具鏈開源授權確認、APK 版本號、檔案大小與以下產出路徑；其中 `dist\` 資料夾會同時產出**最新覆蓋版**與**帶版號封存版**：
1. **快捷提取 APK 路徑（最新覆蓋版，固定檔名）**：
   ```text
   d:\CodeBase\GuiterEvent\MyGMap_guiter\dist\MyGMap-debug.apk
   （Release 模式為 d:\CodeBase\GuiterEvent\MyGMap_guiter\dist\MyGMap-release.apk）
   ```
2. **版號歸檔 APK 路徑（帶版號封存版，保留歷史版本）**：
   ```text
   d:\CodeBase\GuiterEvent\MyGMap_guiter\dist\MyGMap-debug-v<版本>.apk
   （Release 模式為 d:\CodeBase\GuiterEvent\MyGMap_guiter\dist\MyGMap-release-v<版本>.apk）
   ```
3. **Gradle 原始產出 APK 路徑**：
   ```text
   d:\CodeBase\GuiterEvent\MyGMap_guiter\app\build\outputs\apk\debug\app-debug.apk
   ```

---

### 方法二：使用 Android Studio 或手動 Gradle 指令

#### 1. 環境需求
- **OpenJDK 版本**：OpenJDK 17 或 21（推薦 Eclipse Temurin / Adoptium OpenJDK，GPLv2+CE）
- **Android SDK**：`compileSdk = 34`、`minSdk = 26` (Android 8.0+)、`targetSdk = 34`

#### 2. 透過終端機手動執行 Gradle Wrapper
```bash
# Windows PowerShell / CMD
.\gradlew.bat assembleDebug

# macOS / Linux
./gradlew assembleDebug

# 執行單元測試
.\gradlew.bat testDebugUnitTest
```

---

## 📱 手機版專屬功能操作指南

| 功能項目 | 操作方式 |
| :--- | :--- |
| **🔒 閱讀模式 ↔ ✏️ 編輯模式切換** | 點進地圖預設為防誤移的 **「🔒 閱讀模式」**；點擊頂部狀態列的模式膠囊（或在閱讀模式下點擊 POI 卡片的 **「🔓 編輯」**／底部 **「📌 插針」**）即可一鍵切換至 **「✏️ 編輯模式」**，並保留目前位置與縮放倍率。 |
| **⚠️ 編輯模式誤移立即復原** | 在編輯模式下若滑動地圖時誤拖動 POI，頂部會自動彈出琥珀色警示條，點擊 **「↩️ 立即復原」** 即可一鍵還原。 |
| **🗂️ 展開 / 收合圖層抽屜** | 點擊底部工具列最左側的 **「🗂️ 圖層」** 按鈕，或點擊抽屜展開後的右側半透明遮罩（亦支援在遮罩上向左滑動收合）。 |
| **🔍 快速搜尋地點並加入地圖** | 點擊底部 **「🔍 搜尋」** 輸入關鍵字或座標送出；點選地圖上的綠色搜尋圖釘後，點擊底部浮動面板的 **「➕ 加入地圖」** 即可一鍵加入當前圖層。 |
| **📌 手動插針模式** | 點擊底部 **「📌 插針」** 啟動新增標記工具，直接點擊地圖任意處放置圖釘；點擊頂部琥珀色橫幅的 **「🖐️ 手型選取/平移」**（或按手機返回鍵）可隨時退回平移模式。 |
| **📍 一鍵新增目前 GPS 位置** | 點擊右下角綠色懸浮按鈕 **「📍 標記目前位置」** ➔ 授權定位權限 ➔ 輸入「地點名稱」與「備註說明」 ➔ 點擊 **「📍 一鍵加入我的地圖 (自動命名儲存)」**，系統將全自動完成搜尋、加入圖層、填入氣泡窗文字與儲存。 |
| **🗺️ 在 Google Maps App 開啟 (導航/街景)** | 點擊頂部導航列的 **🗺️ 地圖圖示** 或底部 **「⚙️ 模式 ➔ 🗺️ 在 Google Maps App 開啟」**，系統會自動提取目前地圖 `mid` 與選取圖釘/搜尋框座標，可一鍵選擇 **「🧭 路線導航」**、**「🏙️ 查看 360° 街景」** 或 **「🗺️ 載入整張雲端地圖」**。 |
| **📥 匯出下載 KML / KMZ** | 可直接於地圖頁面點擊 **「⚙️ 模式 ➔ 📥 匯出為 KML / KMZ 檔案」**，或在網頁圖層面板點擊三點選單的「匯出成 KML/KMZ」，檔案將自動下載至系統 `Downloads` 目錄。 |
| **🖥️ 切換原始桌面排版 (CSS 逃生門)** | 當需要操作複雜的桌面版彈窗（如匯入檔案、共用權限管理）時，點擊 **「⚙️ 模式 ➔ 📱/🖥️ 切換排版」** 即可立即卸載行動版 CSS 恢復原始桌面視圖。 |

---

## 📂 專案結構總覽

```text
MyGMap_guiter/
├── build.bat                        # Windows 100% 純開源工具鏈一鍵編譯、自動進版與 APK 歸檔腳本
├── version.properties               # App 版本號集中設定檔 (VERSION_MAJOR / MINOR / PATCH / CODE)
├── dist/
│   ├── MyGMap-debug.apk             # 一鍵編譯完成後自動覆蓋更新之最新 APK 檔案
│   └── MyGMap-debug-v<版本>.apk     # 依版本號封存歸檔之歷史 APK (Release 為 MyGMap-release-v<版本>.apk)
├── PROJECT_PLAN.md                  # 專案完整開發藍圖 (Phase 1~19) 與 AI 交接紀錄
├── RELEASE_NOTES.md                 # 各版本更新日誌
├── PROMPTS_GUIDE.md                 # 各階段 AI 開發提示詞參考指南
├── README.md                        # 專案編譯與手機版操作說明文件
├── scripts/
│   └── test_inject_dom.mjs          # 純開源 Node.js 真實 DOM 行為回歸測試套件
└── app/src/main/
    ├── AndroidManifest.xml          # 網路、GPS 定位、下載與外部 Google Maps 套件查詢設定
    ├── assets/
    │   ├── inject_style.css         # 行動版抽屜化、/viewer 滿版地圖、觸控熱區與逃生門樣式
    │   └── inject_script.js         # 多重容錯 DOM 搜尋器、誤移偵測、Closure 事件模擬與 GPS 打卡狀態機
    └── java/com/guiterevent/mygmap/
        ├── MainActivity.kt                  # App 進入點與 Cookie 持久化生命週期管理
        ├── location/LocationHelper.kt       # FusedLocation + LocationManager 雙重備援高精準度定位
        ├── ui/
        │   ├── MyMapScreen.kt               # 主畫面 (WebView + 模式切換狀態列 + 誤移復原橫幅 + 底部工具列 + POI 快捷卡)
        │   ├── EditPinDialog.kt             # 原生 Material 3「✏️ 編輯地點」對話框
        │   ├── BottomActionBar.kt           # 單手操作底部工具列、快速搜尋與 Google Maps 跳轉對話框
        │   └── QuickPinDialog.kt            # 快速標記目前 GPS 位置對話框與自動化進度橫幅
        └── webview/
            ├── MyMapWebViewClient.kt        # 單向 UA 鎖定、預設閱讀模式攔截、Cookie Flush 與網路檢查
            ├── MyMapJsBridge.kt             # @JavascriptInterface (window.AndroidBridge) 雙向通訊
            ├── WebViewInjector.kt           # 模組化 CSS/JS 讀取快取與 JS API 呼叫封裝
            └── MapExportAndIntentHelper.kt  # Google Maps App 導航/街景 Intent 跳轉與 KML/KMZ DownloadManager 處理器
```
