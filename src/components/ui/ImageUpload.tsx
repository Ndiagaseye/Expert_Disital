import React, { useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { getInitials, safeUrl } from '../../lib/format.ts';

interface ImageUploadProps {
  label: string;
  value: string | null | undefined;
  fallbackName?: string;
  onChange: (nextVal: string | null) => void;
  shape?: 'circle' | 'rounded';
}

export function ImageUpload({
  label,
  value,
  fallbackName = 'ED',
  onChange,
  shape = 'circle',
}: ImageUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFile = (file: File) => {
    setError(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Format accepté : PNG, JPG ou WebP.');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setError('Taille maximale : 3 Mo.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 480;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          onChange(dataUrl);
        } else {
          onChange(String(reader.result));
        }
      };
      img.onerror = () => setError('Impossible de lire l’image sélectionnée.');
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const resolved = safeUrl(value);

  return (
    <div className="flex items-center gap-4">
      <div
        className={`w-16 h-16 shrink-0 overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm font-semibold text-slate-600 dark:text-slate-300 ${
          shape === 'circle' ? 'rounded-full' : 'rounded-xl'
        }`}
      >
        {resolved ? (
          <img
            src={resolved}
            alt={label}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{getInitials(fallbackName)}</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">{label}</p>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Importer
          </button>
          {resolved && (
            <button
              type="button"
              onClick={() => onChange(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg text-slate-500 hover:text-[#EF4444] transition-colors whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              Retirer
            </button>
          )}
        </div>
        {error && <p className="mt-1 text-xs text-[#EF4444]">{error}</p>}
      </div>
    </div>
  );
}
