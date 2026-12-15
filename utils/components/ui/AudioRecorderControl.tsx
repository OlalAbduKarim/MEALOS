import React, { useEffect, useRef, useState } from 'react';
import { fieldOfflineSync, isLocalBlobToken } from '../../services/fieldOfflineDb';
import { fieldStudioService } from '../../services/fieldStudioService';

interface AudioRecorderControlProps {
  ownerRecordId: string;
  value?: string | string[] | null;
  onChange: (nextVal: string | null) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}

const formatDuration = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const AudioRecorderControl: React.FC<AudioRecorderControlProps> = ({
  ownerRecordId,
  value,
  onChange,
  disabled = false,
  compact = false,
  label
}) => {
  const currentValue = Array.isArray(value) ? value[0] || null : value || null;

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [isLoadingUrl, setIsLoadingUrl] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  // Resolve playback URL from Dexie Blob or private Supabase signed URL
  useEffect(() => {
    let active = true;
    let createdObjectUrl: string | null = null;

    const resolveUrl = async () => {
      if (!currentValue) {
        setPlaybackUrl(null);
        return;
      }
      setIsLoadingUrl(true);
      try {
        if (isLocalBlobToken(currentValue)) {
          const row = await fieldOfflineSync.getMediaBlob(currentValue);
          if (active && row?.blob) {
            createdObjectUrl = URL.createObjectURL(row.blob);
            setPlaybackUrl(createdObjectUrl);
          }
        } else {
          const signed = await fieldStudioService.getSignedMediaUrl(currentValue);
          if (active) setPlaybackUrl(signed);
        }
      } finally {
        if (active) setIsLoadingUrl(false);
      }
    };

    resolveUrl();
    return () => {
      active = false;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [currentValue]);

  // Cleanup recorder & audio context on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const drawWaveform = () => {
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const renderFrame = () => {
      if (!analyserRef.current) return;
      rafRef.current = requestAnimationFrame(renderFrame);
      analyser.getByteTimeDomainData(dataArray);

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.lineWidth = 2;
      ctx.strokeStyle = '#38bdf8';
      ctx.beginPath();

      const sliceWidth = canvas.width / bufferLength;
      let x = 0;
      for (let i = 0; i < bufferLength; i++) {
        const v = dataArray[i] / 128.0;
        const y = (v * canvas.height) / 2;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceWidth;
      }
      ctx.lineTo(canvas.width, canvas.height / 2);
      ctx.stroke();
    };

    renderFrame();
  };

  const stopRecordingInternal = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    analyserRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleStartRecording = async () => {
    setErrorMsg(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone recording is not supported in this browser or context.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setErrorMsg('MediaRecorder API is unavailable on this device.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeCandidate = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = mimeCandidate
        ? new MediaRecorder(stream, { mimeType: mimeCandidate })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const mimeType = recorder.mimeType || mimeCandidate || 'audio/webm';
        const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (streamRef.current) {
          streamRef.current.getTracks().forEach(t => t.stop());
          streamRef.current = null;
        }
        if (blob.size > 0) {
          if (currentValue && isLocalBlobToken(currentValue)) {
            await fieldOfflineSync.deleteMediaBlob(currentValue);
          }
          const token = await fieldOfflineSync.saveMediaBlob({
            ownerRecordId,
            kind: 'audio',
            filename: `audio_${Date.now()}.${ext}`,
            blob
          });
          onChange(token);
        }
      };

      // Live waveform analyser
      const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextCtor) {
        const audioCtx = new AudioContextCtor();
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyserRef.current = analyser;
      }

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setElapsedSec(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setElapsedSec(prev => prev + 1);
      }, 1000);
      window.requestAnimationFrame(drawWaveform);
    } catch (err: any) {
      setErrorMsg(
        err?.name === 'NotAllowedError'
          ? 'Microphone permission denied. Please allow microphone access to record field audio.'
          : err?.message || 'Unable to access microphone.'
      );
    }
  };

  const handleRemove = async () => {
    if (currentValue && isLocalBlobToken(currentValue)) {
      await fieldOfflineSync.deleteMediaBlob(currentValue);
    }
    onChange(null);
    setPlaybackUrl(null);
  };

  return (
    <div className={`rounded-lg border border-slate-200 bg-slate-50 ${compact ? 'p-2.5' : 'p-3.5'} space-y-2.5`}>
      {label && <div className="text-xs font-medium text-slate-700">{label}</div>}

      {errorMsg && (
        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5">
          {errorMsg}
        </div>
      )}

      {isRecording ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-rose-700">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-600" />
              Recording Audio
            </div>
            <span className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
              {formatDuration(elapsedSec)}
            </span>
          </div>
          <canvas
            ref={canvasRef}
            width={360}
            height={44}
            className="w-full h-11 rounded bg-slate-900 border border-slate-700"
          />
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={stopRecordingInternal}
              className="min-h-[40px] px-4 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
            >
              Stop & Save Recording
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {!currentValue ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-500">
                Records voice interviews or testimonies locally — works offline.
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={handleStartRecording}
                className="min-h-[40px] px-3.5 py-2 rounded-md bg-primary hover:bg-primary-dark text-white text-xs font-semibold disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
                </svg>
                Record Audio
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-emerald-700">
                  {isLocalBlobToken(currentValue)
                    ? 'Audio saved offline (ready for sync)'
                    : 'Audio stored securely in private vault'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={handleStartRecording}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Re-record
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={handleRemove}
                    className="px-2.5 py-1 rounded border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-medium cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
              {isLoadingUrl ? (
                <div className="text-xs text-slate-500 py-1">Loading audio stream...</div>
              ) : playbackUrl ? (
                <audio controls src={playbackUrl} className="w-full h-9" />
              ) : (
                <div className="text-xs text-amber-700">Audio file path recorded ({currentValue.slice(0, 28)}...).</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
