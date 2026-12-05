import { Button, Stack, Text } from "@mantine/core";
import IconMicrophone from "@tabler/icons-react/icons/IconMicrophone";
import { useRef, useState, useSyncExternalStore } from "react";

import { SPEECH_UNAVAILABLE, speechErrorMessage } from "../../lib/utils/speech";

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

type SpeechErrorEvent = {
  /** not-allowed, service-not-allowed, audio-capture, network, no-speech… */
  readonly error: string;
};

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  addEventListener: {
    (type: "result", listener: (event: SpeechEvent) => void): void;
    (type: "error", listener: (event: SpeechErrorEvent) => void): void;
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
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);

  if (!supported) {
    return (
      <Text size="xs" c="dimmed">
        {SPEECH_UNAVAILABLE}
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
    recognition.addEventListener("error", (event) => {
      // Chrome reports a denied microphone, missing hardware and an offline
      // recognizer through this one event. Say which one it was: otherwise the
      // button just flashes and looks broken.
      setListening(false);
      setError(speechErrorMessage(event.error));
    });
    recognition.addEventListener("end", () => {
      setListening(false);
      recognitionRef.current = null;
    });
    recognitionRef.current = recognition;
    setError(null);
    setListening(true);

    try {
      recognition.start();
    } catch {
      setListening(false);
      setError(speechErrorMessage(""));
    }
  };

  return (
    <Stack gap={4} align="flex-start">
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
      {error ? (
        <Text size="xs" c="red.7" role="alert">
          {error}
        </Text>
      ) : null}
    </Stack>
  );
}
