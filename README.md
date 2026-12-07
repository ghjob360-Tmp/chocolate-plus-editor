# Chocolate Plus 網頁編輯器（非官方）

以 Web MIDI 編輯 M-Vave Chocolate / Chocolate Plus 的設定，並提供在瀏覽器端執行的進階 Pattern 序列。
協議依據 [cbix/mvave-chocolate-sysex](https://github.com/cbix/mvave-chocolate-sysex) 的逆向紀錄。

- 裝置設定：模式、TRS、按鈕 A/B（CC / 系統訊息 / Latching）；C/D 為推測位址
- Pattern：觸發（可學習）→ 音符/CC/PC/PB/SysEx 序列、循環、CC 漸變／歐幾里得／琶音產生器、匯出 .mid
- SysEx 主控台：原始傳送、位址寫入探索、MIDI 紀錄
- 需桌面 Chrome/Edge、USB 連線（藍牙 MIDI 無法寫入設定）

`node tests/verify.mjs` 以 README 的 47 筆封包驗證 checksum 公式。

## M-VAVE MS1（無線 MIDI 轉接器）
官方未公開設定協議，因此不改寫其內部設定，而是提供：連線偵測／即時監看／Identity 查詢／Panic、
無線品質測試（延遲、抖動、掉包、亂序）、以及路由與轉換（過濾、移調、改頻道、力度縮放、CC 重對應、CC 節流、鍵盤分割、八度疊層）。
`node tests/router.mjs` 驗證轉換邏輯。
