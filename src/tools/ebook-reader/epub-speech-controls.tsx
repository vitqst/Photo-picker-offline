import type { EpubSpeech } from "./epub-speech";

const copy = {
  en: {
    start: "Read aloud", pause: "Pause", resume: "Resume", stop: "Stop reading", rate: "Reading speed",
    unavailable: "Read-aloud is unavailable.",
    "no-local-voice": "No on-device voices are available.",
    finished: "End of book.",
    error: "Read-aloud could not continue.",
  },
  vi: {
    start: "Đọc thành tiếng", pause: "Tạm dừng", resume: "Tiếp tục", stop: "Dừng đọc", rate: "Tốc độ đọc",
    unavailable: "Không thể đọc thành tiếng.",
    "no-local-voice": "Không có giọng đọc trên thiết bị.",
    finished: "Đã đến cuối sách.",
    error: "Không thể tiếp tục đọc thành tiếng.",
  },
};

const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function EpubSpeechControls({ locale, speech }: { locale: keyof typeof copy; speech: EpubSpeech }) {
  const t = copy[locale];
  const { status, rate } = speech;
  const active = status === "speaking" || status === "paused";
  const disabled = status === "unavailable" || status === "no-local-voice";
  const message = disabled || status === "finished" || status === "error" ? t[status] : "";
  const action = status === "speaking" ? "pause" : status === "paused" ? "resume" : "start";
  const number = new Intl.NumberFormat(locale);

  return <div className="epub-speech-controls" role="group" aria-label={t.start} lang={locale}>
    <button type="button" disabled={disabled} onClick={speech[action]}>{t[action]}</button>
    <button type="button" disabled={!active} onClick={speech.stop}>{t.stop}</button>
    <label>
      {t.rate}
      <select disabled={disabled} value={rate} onChange={(event) => speech.setRate(Number(event.target.value))}>
        {rates.map((value) => <option key={value} value={value}>{number.format(value)}×</option>)}
      </select>
    </label>
    <span role="status">{message}</span>
  </div>;
}
