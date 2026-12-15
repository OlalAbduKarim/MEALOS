import React, { useEffect, useRef, useState } from 'react';
import { fieldOfflineSync, isLocalBlobToken } from '../../services/fieldOfflineDb';
import { fieldStudioService } from '../../services/fieldStudioService';

interface FieldPhotoCaptureProps {
  ownerRecordId: string;
  value?: string[] | string | null;
  onChange: (nextUrls: string[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  label?: string;
}

const MAX_WIDTH_PX = 1600;
const JPEG_QUALITY = 0.8;

const compressImageToJpegBlob = (file: File): Promise<Blob> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let width = img.width;
      let height = img.height;
      if (width > MAX_WIDTH_PX) {
        height = Math.round((height * MAX_WIDTH_PX) / width);
        width = MAX_WIDTH_PX;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        blob => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to compress image'));
        },
        'image/jpeg',
        JPEG_QUALITY
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to decode selected image file.'));
    };
    img.src = objectUrl;
  });
};

export const FieldPhotoCapture: React.FC<FieldPhotoCaptureProps> = ({
  ownerRecordId,
  value,
  onChange,
  multiple = true,
  disabled = false,
  label
}) => {
  const tokens: string[] = Array.isArray(value)
    ? value.filter(Boolean)
    : typeof value === 'string' && value
      ? [value]
      : [];

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [zoomedUrl, setZoomedUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const objectUrls: string[] = [];

    const resolveAll = async () => {
      const nextMap: Record<string, string> = {};
      for (const token of tokens) {
        if (isLocalBlobToken(token)) {
          const row = await fieldOfflineSync.getMediaBlob(token);
          if (row?.blob) {
            const url = URL.createObjectURL(row.blob);
            objectUrls.push(url);
            nextMap[token] = url;
          }
        } else {
          const signed = await fieldStudioService.getSignedMediaUrl(token);
          if (signed) nextMap[token] = signed;
        }
      }
      if (active) setResolvedUrls(nextMap);
    };

    resolveAll();
    return () => {
      active = false;
      objectUrls.forEach(u => URL.revokeObjectURL(u));
    };
  }, [tokens.join('|')]);

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    setIsProcessing(true);

    try {
      const addedTokens: string[] = [];
      const limit = multiple ? files.length : 1;
      for (let i = 0; i < limit; i++) {
        const file = files[i];
        const compressed = await compressImageToJpegBlob(file);
        const token = await fieldOfflineSync.saveMediaBlob({
          ownerRecordId,
          kind: 'image',
          filename: `photo_${Date.now()}_${i}.jpg`,
          blob: compressed
        });
        addedTokens.push(token);
      }

      if (multiple) {
        onChange([...tokens, ...addedTokens]);
      } else {
        // Remove old local blob if replacing single photo
        for (const oldToken of tokens) {
          if (isLocalBlobToken(oldToken)) {
            await fieldOfflineSync.deleteMediaBlob(oldToken);
          }
        }
        onChange(addedTokens);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to capture/compress image.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRemovePhoto = async (token: string) => {
    if (isLocalBlobToken(token)) {
      await fieldOfflineSync.deleteMediaBlob(token);
    }
    onChange(tokens.filter(t => t !== token));
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
      {label && <div className="text-xs font-medium text-slate-700">{label}</div>}

      {errorMsg && (
        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          multiple={multiple}
          className="hidden"
          onChange={e => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple={multiple}
          className="hidden"
          onChange={e => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          disabled={disabled || isProcessing}
          onClick={() => cameraInputRef.current?.click()}
          className="min-h-[40px] px-3.5 py-2 rounded-md bg-primary hover:bg-primary-dark text-white text-xs font-semibold disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z" />
          </svg>
          {isProcessing ? 'Compressing...' : 'Take Photo'}
        </button>

        <button
          type="button"
          disabled={disabled || isProcessing}
          onClick={() => galleryInputRef.current?.click()}
          className="min-h-[40px] px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold disabled:opacity-50 cursor-pointer"
        >
          Choose from Device
        </button>

        <span className="text-[11px] text-slate-500">
          Auto-compressed (max 1600px JPEG) · Works offline
        </span>
      </div>

      {tokens.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {tokens.map((token, idx) => {
            const src = resolvedUrls[token];
            return (
              <div
                key={token}
                className="relative group rounded-md border border-slate-200 bg-white overflow-hidden aspect-square"
              >
                {src ? (
                  <img
                    src={src}
                    alt={`Field capture ${idx + 1}`}
                    onClick={() => setZoomedUrl(src)}
                    className="w-full h-full object-cover cursor-zoom-in"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[11px] text-slate-400">
                    Loading...
                  </div>
                )}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleRemovePhoto(token)}
                  aria-label="Remove photo"
                  className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-900/80 text-white text-xs flex items-center justify-center hover:bg-rose-600 cursor-pointer"
                >
                  &times;
                </button>
              </div>
            );
          })}
        </div>
      )}

      {zoomedUrl && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setZoomedUrl(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh]">
            <img src={zoomedUrl} alt="Zoomed field capture" className="max-h-[85vh] rounded-lg shadow-2xl" />
            <button
              type="button"
              onClick={() => setZoomedUrl(null)}
              className="mt-2 mx-auto block px-4 py-1.5 rounded bg-white text-slate-900 text-xs font-semibold cursor-pointer"
            >
              Close Preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
