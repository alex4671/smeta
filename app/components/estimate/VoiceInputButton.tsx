import { Button, Text } from "@mantine/core";
import IconMicrophone from "@tabler/icons-react/icons/IconMicrophone";
import { useRef, useState, useSyncExternalStore } from "react";

/**
 * Browser speech recognition, when the browser has it.
 *
 * The ticket allows voice as an enhancement: Chromium exposes
 * `SpeechRecognition` (or the prefixed name), Safari and Firefox may not. When
 * it is absent the component explains the fallback instead of hiding the
 * feature, and the textarea stays the source of truth.
 */
type SpeechResult = {
  readonly isFinal: boolean;
  readonly 0: { transcript: string };
};

type SpeechEvent = {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechResult>;
};

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  addEventListener: {
    (type: "result", listener: (event: SpeechEvent) => void): void;
    (type: "error", listener: () => void): void;
    (type: "end", listener: () => void): void;
  };
};

type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;

  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };

  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function VoiceInputButton({
  onTranscript,
}: {
  onTranscript: (text: string) => void;
}) {
  const supported = useSyncExternalStore(
    () => () => {},
    () => recognitionConstructor() !== null,
    () => false,
  );
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<Recognition | null>(null);

  if (!supported) {
    return (
      <Text size="xs" c="dimmed">
        Голосовой ввод недоступен в этом браузере — введите текст. В Chrome
        можно надиктовать описание кнопкой микрофона.
      </Text>
    );
  }

  const start = () => {
    const Constructor = recognitionConstructor();

    if (!Constructor) return;

    const recognition = new Constructor();

    recognition.lang = "ru-RU";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.addEventListener("result", (event) => {
      let transcript = "";

      for (
        let index = event.resultIndex;
        index < event.results.length;
        index += 1
      ) {
        const result = event.results[index];

        if (result.isFinal) transcript += " " + result[0].transcript;
      }

      const text = transcript.trim();

      if (text.length > 0) onTranscript(text);
    });
    recognition.addEventListener("error", () => setListening(false));
    recognition.addEventListener("end", () => setListening(false));
    recognitionRef.current = recognition;
    setListening(true);

    try {
      recognition.start();
    } catch {
      setListening(false);
    }
  };

  return (
    <Button
      type="button"
      variant="default"
      leftSection={<IconMicrophone size={18} stroke={2} />}
      onClick={start}
      loading={listening}
      style={{ minHeight: 44 }}
    >
      {listening ? "Слушаю…" : "Надиктовать"}
    </Button>
  );
}
