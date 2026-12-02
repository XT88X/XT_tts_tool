/** 浏览器语音合成封装：音色读取、长文本分段与播报控制 */

export interface SpeakOptions {
  text: string;
  voiceURI?: string;
  /** 音调，范围 0.5 ~ 2，默认 1 */
  pitch?: number;
  /** 语速，范围 0.5 ~ 2，默认 1 */
  rate?: number;
  onEnd?: () => void;
  onError?: () => void;
}

/** 当前环境是否支持语音合成 */
export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/** 读取可用音色；部分浏览器需要等待 voiceschanged 事件 */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (!isSpeechSupported()) {
      resolve([]);
      return;
    }
    const synth = window.speechSynthesis;
    const current = synth.getVoices();
    if (current.length) {
      resolve(current);
      return;
    }

    const handleChange = () => {
      synth.removeEventListener('voiceschanged', handleChange);
      resolve(synth.getVoices());
    };
    synth.addEventListener('voiceschanged', handleChange);

    // 兜底：个别浏览器不会触发 voiceschanged
    window.setTimeout(() => {
      synth.removeEventListener('voiceschanged', handleChange);
      resolve(synth.getVoices());
    }, 1500);
  });
}

/** 按标点切分长文本，避免单段过长被浏览器截断 */
export function splitText(text: string, maxLength = 120): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const sentences = normalized.split(/(?<=[。！？；!?;])/);
  const chunks: string[] = [];
  let buffer = '';

  sentences.forEach((sentence) => {
    if (buffer && (buffer + sentence).length > maxLength) {
      chunks.push(buffer);
      buffer = sentence;
    } else {
      buffer += sentence;
    }
  });
  if (buffer) chunks.push(buffer);

  return chunks;
}

/** 默认优先中文音色，其次取第一个可用音色 */
function pickDefaultVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  return voices.find((voice) => voice.lang.toLowerCase().startsWith('zh')) ?? voices[0];
}

/** 开始播报，会先停止当前队列 */
export function speak({
  text,
  voiceURI,
  pitch = 1,
  rate = 1,
  onEnd,
  onError,
}: SpeakOptions): void {
  if (!isSpeechSupported()) {
    onError?.();
    return;
  }

  const synth = window.speechSynthesis;
  synth.cancel();

  const chunks = splitText(text);
  if (!chunks.length) {
    onError?.();
    return;
  }

  const voices = synth.getVoices();
  const voice = voices.find((item) => item.voiceURI === voiceURI) ?? pickDefaultVoice(voices);

  chunks.forEach((chunk, index) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = 'zh-CN';
    }
    utterance.pitch = pitch;
    utterance.rate = rate;

    if (index === chunks.length - 1) {
      utterance.onend = () => onEnd?.();
    }
    utterance.onerror = () => onError?.();

    synth.speak(utterance);
  });
}

/** 停止播报并清空队列 */
export function stopSpeaking(): void {
  if (isSpeechSupported()) {
    window.speechSynthesis.cancel();
  }
}

/** 暂停播报 */
export function pauseSpeaking(): void {
  if (isSpeechSupported()) {
    window.speechSynthesis.pause();
  }
}

/** 继续播报 */
export function resumeSpeaking(): void {
  if (isSpeechSupported()) {
    window.speechSynthesis.resume();
  }
}
