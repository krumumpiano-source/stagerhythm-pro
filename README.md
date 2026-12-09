# StageRhythm Pro — iPad Offline PWA Rhythm Box

เว็บแอป Rhythm Box แบบ **Offline PWA 100%** ออกแบบสำหรับใช้งานแนวนอน (Landscape) บน iPad เพื่อเล่นสดบนเวทีและทำจังหวะจากไฟล์ MIDI

## โครงสร้างโปรเจค
- `index.html` — หน้าเล่นสด (LIVE STAGE) และหน้าตกแต่งจังหวะ/มิกเซอร์ (STUDIO)
- `style.css` — Dark Stage UI รองรับการสัมผัสบน iPad
- `manifest.json` & `sw.js` — ตั้งค่า PWA และการแคชไฟล์ใช้งานออฟไลน์
- `js/storage.js` — จัดเก็บสถานะและไฟล์เสียง Sample/Kit ถาวรใน IndexedDB v2
- `js/audio-engine.js` — Web Audio Lookahead Engine, Stereo Routing/Split L-R, Master Limiter, 6/8 & Multi-Bar, Velocity Layers, Round-Robin, Hi-Hat Choke
- `js/midi-groove.js` — MIDI Slicer (กรอง Ch.10 อัตโนมัติ, อ่าน Time Signature, Multi-Bar) และสูตร Groove
- `js/drummer-style.js` — สร้างร่องกลอง, Ghost Note และลูกส่ง Fill ตามสไตล์ (Pop / Funk / Rock / Lukthung)
- `js/pedal-control.js` — รองรับสวิตช์เท้า Bluetooth HID และ Web MIDI พร้อมโหมด Learn
- `js/ui-modal.js` — Custom Modal & Toast แทน `prompt()`/`alert()` เพื่อความเสถียรบน iPadOS PWA
- `js/main.js` — ตัวควบคุมหลัก, Setlist, Auto-Fill Map, Mixer และ WakeLock

## Automated Unit Tests

รันเทสต์ลอจิกหลัก (velocity formula, Groove humanizer, MIDI slicer) ด้วย Node เวอร์ชัน 18+ โดยใช้ test runner ในตัว ไม่ต้องติดตั้ง dependency เพิ่ม:

```powershell
npm test
# หรือไม่มี npm
node --test
```

เทสต์อยู่ในโฟลเดอร์ `test/` ครอบคลุม:
- `velocity-presets.test.mjs` — clamping, lane alias, step→grid mapping ทุกมิเตอร์ (4/4, 3/4, 2/4, 5/4, 6/8), preset velocity resolution, auto-balance trims, ความครบถ้วนของ built-in presets
- `midi-groove.test.mjs` — การแบ่งหมวด section จากชื่อไฟล์ drum library, velocity/micro-timing humanizer (ใช้ RNG แบบ deterministic), การ parse/สไลซ์ไฟล์ MIDI (time signature, tempo, Ch.10 filter, dedup, quantize, preserve-feel offset)

## วิธีรันทดสอบในเครื่อง (Local Server)
เนื่องจากใช้ ES Modules และ Service Worker ต้องเปิดผ่าน HTTP Server (ห้ามดับเบิลคลิก `index.html` ตรง ๆ):

```powershell
# ใช้ Python (ถ้ามี)
python -m http.server 8080

# หรือใช้ Node.js
npx serve -p 8080 .
```
จากนั้นเปิดเบราว์เซอร์ไปที่ `http://localhost:8080` (หรือ IP ของเครื่องคอมพิวเตอร์เมื่อเปิดจาก iPad ใน Wi-Fi เดียวกัน แล้วกด **Share → Add to Home Screen** เพื่อใช้งานเป็น Offline PWA)

## ตัวอย่างไฟล์ `kit-manifest.json` สำหรับโหลดชุดกลองสมจริง
เลือกไฟล์ `kit-manifest.json` พร้อมไฟล์เสียง `.wav` / `.ogg` ทั้งหมดพร้อมกันในปุ่ม **📂 โหลดชุดกลองเพิ่ม**:

```json
{
  "kitName": "Live Acoustic Maple Kit",
  "lanes": {
    "kick": {
      "layers": [
        { "minVel": 1, "maxVel": 80, "files": ["kick_soft_1.wav", "kick_soft_2.wav"] },
        { "minVel": 81, "maxVel": 127, "files": ["kick_hard_1.wav", "kick_hard_2.wav"] }
      ]
    },
    "snare": {
      "layers": [
        { "minVel": 1, "maxVel": 60, "files": ["snare_ghost_1.wav", "snare_ghost_2.wav"] },
        { "minVel": 61, "maxVel": 105, "files": ["snare_med_1.wav", "snare_med_2.wav"] },
        { "minVel": 106, "maxVel": 127, "files": ["snare_hard_1.wav", "snare_hard_2.wav"] }
      ]
    }
  }
}
```
