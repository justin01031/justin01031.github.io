# 名古屋・大阪 親子之旅（旅行規劃網站）

## 在自己的電腦上用 localhost 開啟

1. 解壓縮資料夾，打開終端機進入該資料夾。
2. 執行：`python3 -m http.server 8765`
   （沒有 Python 的話可用 `npx serve -l 8765`）
3. 瀏覽器開啟 http://localhost:8765

不能直接雙擊 index.html，因為網站要用 fetch 讀取 trip.json。
地圖（Leaflet）與 Huninn 字型從網路載入，需要連線。

## 檔案

- `trip.json`：旅程資料（行程、住宿、匯率、人數、攜帶用品）。日期列、日數、幣別、插圖都由它產生。
- `app.js`、`style.css`、`index.html`：網站本體，和旅程資料分開。
- `ASSUMPTIONS.md`：假設與待查項目。

## 資料儲存

編輯內容存在瀏覽器 localStorage 草稿。工具選單可匯出／匯入 JSON、匯出 ICS（以 Asia/Tokyo 計算）、還原初始資料。
要永久改初始資料，直接編輯 trip.json 後重新整理並按「還原初始資料」。

## 之後怎麼改

直接說「第二天早上改去某處」「加兩位旅客」「12/14 去某景點」，只需要更新 trip.json 的對應項目。
