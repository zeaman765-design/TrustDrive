import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import jsQR from 'jsqr';
import { Camera, CameraOff, Upload } from 'lucide-react';

export function QrScannerPanel({
  onDetected,
}: {
  onDetected: (rawText: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [active, setActive] = useState(true);

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let stopped = false;

    const tick = () => {
      if (stopped) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height);
          if (code?.data) {
            stopped = true;
            setActive(false);
            onDetected(code.data);
            return;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser. Upload a QR image or use manual lookup.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' } })
      .then((mediaStream) => {
        if (stopped) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = mediaStream;
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
          void videoRef.current.play();
        }
        rafId = requestAnimationFrame(tick);
      })
      .catch(() => {
        setCameraError(
          'Camera access was denied or no camera was detected. Upload a QR image or use manual lookup.'
        );
      });

    return () => {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [active, onDetected]);

  const handleImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);

    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setUploadError('Unable to decode image.');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height);
        if (code?.data) {
          onDetected(code.data);
        } else {
          setUploadError('No readable QR code found in the selected image.');
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setUploadError('Invalid image file.');
    };
    img.src = objectUrl;
  };

  return (
    <div className="space-y-3">
      {cameraError ? (
        <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <CameraOff className="h-5 w-5 shrink-0 text-amber-600" />
          <span>{cameraError}</span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900 p-3 text-center">
          <div className="mb-2 flex items-center justify-center gap-1.5 text-xs font-medium text-slate-300">
            <Camera className="h-4 w-4 text-emerald-400" />
            <span>Point camera at TrustDrive License QR Code</span>
          </div>
          <video
            ref={videoRef}
            playsInline
            muted
            className="mx-auto max-h-64 w-full rounded-lg object-cover"
          />
          <canvas ref={canvasRef} className="hidden" />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
        <span className="font-medium text-slate-700">Or upload a QR image screenshot:</span>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">
          <Upload className="h-3.5 w-3.5" />
          <span>Choose QR Image</span>
          <input
            type="file"
            accept="image/*"
            onChange={handleImageUpload}
            className="sr-only"
          />
        </label>
      </div>

      {uploadError ? (
        <p className="text-xs font-medium text-rose-600" role="alert">
          {uploadError}
        </p>
      ) : null}
    </div>
  );
}
