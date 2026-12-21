"use client";

import { useEffect, useRef, useState } from "react";
import { useRecognitionSupported, useSpeechRecognition } from "./client";

export function useTagalogDictation() {
  const available = useRecognitionSupported();
  const { listen, stop } = useSpeechRecognition();
  const recording = useRef(false);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(
    () => () => {
      if (recording.current) {
        recording.current = false;
        stop();
      }
    },
    [stop],
  );

  async function record(onTranscript: (text: string) => void) {
    if (!available || recording.current) return;
    recording.current = true;
    setListening(true);
    setStatus("Listening…");
    try {
      const transcript = await listen();
      if (!recording.current) return;
      if (transcript) {
        onTranscript(transcript);
        setStatus("Check the transcript before continuing.");
      } else {
        setStatus("No speech detected. Try again or keep typing.");
      }
    } catch {
      if (recording.current) setStatus("The microphone is unavailable. You can keep typing.");
    } finally {
      if (recording.current) {
        recording.current = false;
        setListening(false);
      }
    }
  }

  return { available, listening, status, record, stop, clearStatus: () => setStatus("") };
}
