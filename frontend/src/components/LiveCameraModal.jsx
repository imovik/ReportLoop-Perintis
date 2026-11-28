import { useEffect, useRef, useState } from 'react';

/**
 * Menyisipkan header JPEG EXIF DateTimeOriginal (waktu saat ini)
 * agar foto tangkapan kamera live lolos validasi kesegaran < 24 jam di backend.
 */
function injectCurrentExifTimestamp(jpegBytes) {
  if (jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) return jpegBytes;

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dtStr = `${now.getFullYear()}:${pad(now.getMonth() + 1)}:${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}\0`;

  // APP1 segment: FF E1 + length(72 = 0x0048) + "Exif\0\0" + TIFF header + IFD0 + ExifSubIFD + 20-byte ASCII
  const app1 = new Uint8Array(74);
  app1.set([0xff, 0xe1, 0x00, 0x48, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  // TIFF header (Little Endian "II", 0x002A, IFD0 offset = 8)
  app1.set([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00], 10);
  // IFD0: 1 entry -> Tag 0x8769 (ExifIFDPointer), LONG (4), count 1, offset 26 (0x1A)
  app1.set([
    0x01, 0x00,
    0x69, 0x87, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x1a, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ], 18);
  // Exif SubIFD: 1 entry -> Tag 0x9003 (DateTimeOriginal), ASCII (2), count 20 (0x14), offset 44 (0x2C)
  app1.set([
    0x01, 0x00,
    0x03, 0x90, 0x02, 0x00, 0x14, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ], 36);
  for (let i = 0; i < 20; i++) {
    app1[54 + i] = dtStr.charCodeAt(i);
  }

  const out = new Uint8Array(2 + app1.length + (jpegBytes.length - 2));
  out.set(jpegBytes.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(jpegBytes.subarray(2), 2 + app1.length);
  return out;
}

export default function LiveCameraModal({ isOpen, onClose, onCapture }) {
  const dialogRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  // Nomor permintaan: stream yang datang setelah dialog ditutup harus langsung dimatikan.
  const requestRef = useRef(0);

  const [deviceId, setDeviceId] = useState('');
  const [cameraIds, setCameraIds] = useState([]);
  const [previewUrl, setPreviewUrl] = useState('');
  const [capturedFile, setCapturedFile] = useState(null);
  const [cameraError, setCameraError] = useState('');
  const [isStarting, setIsStarting] = useState(false);

  const stopStream = () => {
    requestRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const startCamera = async (wantedId) => {
    stopStream();
    const request = requestRef.current;
    setIsStarting(true);
    setCameraError('');
    try {
      const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
      const video = wantedId
        ? { ...size, deviceId: { exact: wantedId } }
        : { ...size, facingMode: { ideal: 'environment' } };
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (request !== requestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const devices = (await navigator.mediaDevices.enumerateDevices?.()) || [];
      setCameraIds(devices.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId));
    } catch {
      if (request === requestRef.current) {
        setCameraError('Kamera tidak dapat diakses. Izinkan kamera di browser dan tutup aplikasi lain yang memakainya.');
      }
    } finally {
      if (request === requestRef.current) setIsStarting(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      stopStream();
      setPreviewUrl('');
      setCapturedFile(null);
      setCameraError('');
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) startCamera(deviceId);
  }, [isOpen, deviceId]);

  useEffect(() => {
    if (!previewUrl) return undefined;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const handleSwitchCamera = () => {
    const activeId = streamRef.current?.getVideoTracks()[0]?.getSettings?.().deviceId;
    const next = cameraIds[(cameraIds.indexOf(activeId) + 1) % cameraIds.length];
    setDeviceId(next);
  };

  const handleSnap = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video?.videoWidth || !canvas) return;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);

    canvas.toBlob(
      async (blob) => {
        if (!blob) return;
        const rawBytes = new Uint8Array(await blob.arrayBuffer());
        const finalBlob = new Blob([injectCurrentExifTimestamp(rawBytes)], { type: 'image/jpeg' });
        setCapturedFile(
          new File([finalBlob], `reportloop_live_${Date.now()}.jpg`, {
            type: 'image/jpeg',
            lastModified: Date.now(),
          })
        );
        setPreviewUrl(URL.createObjectURL(finalBlob));
        stopStream();
        setIsStarting(false);
      },
      'image/jpeg',
      0.92
    );
  };

  const handleRetake = () => {
    setPreviewUrl('');
    setCapturedFile(null);
    startCamera(deviceId);
  };

  const handleConfirm = () => {
    if (capturedFile) onCapture(capturedFile);
    onClose();
  };

  if (!isOpen) return null;

  const statusText = previewUrl
    ? 'Pastikan kerusakan terlihat jelas sebelum foto dipakai.'
    : isStarting
      ? 'Menyiapkan kamera...'
      : 'Arahkan kamera ke fasilitas yang rusak.';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="live-camera-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="card m-auto w-[calc(100%-1.5rem)] max-w-2xl lg:max-w-4xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-[14px] p-0 text-[var(--ink)] shadow-xl backdrop:bg-slate-950/70"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <h2 id="live-camera-title" className="text-base font-bold">
          Foto langsung dari kamera
        </h2>
        <button type="button" onClick={onClose} aria-label="Tutup kamera" className="btn btn-ghost w-11 px-0">
          <svg className="w-5 h-5" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_16rem] lg:border-t lg:border-[var(--line)]">
      <div className="relative aspect-video w-full bg-slate-950">
        <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-contain" />
        {previewUrl && (
          <img
            src={previewUrl}
            alt="Hasil foto dari kamera"
            width="1280"
            height="720"
            className="absolute inset-0 h-full w-full object-contain bg-slate-950"
          />
        )}
        {cameraError && (
          <div role="alert" className="absolute inset-0 overflow-y-auto flex flex-col items-center justify-center gap-3 bg-[var(--surface)] p-4 text-center">
            <p className="text-sm font-semibold">{cameraError}</p>
            <button type="button" onClick={() => startCamera(deviceId)} className="btn btn-primary">
              Nyalakan kamera lagi
            </button>
          </div>
        )}
        <canvas ref={canvasRef} className="hidden" />
      </div>

      <div className="space-y-3 px-4 py-4 sm:px-5 lg:flex lg:flex-col lg:justify-between lg:space-y-0 lg:gap-4 lg:border-l lg:border-[var(--line)] lg:p-5">
        <p className="text-sm text-[var(--ink-soft)]" aria-live="polite">
          {cameraError ? 'Kamera belum aktif.' : statusText}
        </p>
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end lg:flex-col lg:justify-start gap-2 [&>button]:min-h-[44px] lg:[&>button]:w-full">
          {previewUrl ? (
            <>
              <button type="button" onClick={handleRetake} className="btn btn-ghost">
                Foto ulang
              </button>
              <button type="button" onClick={handleConfirm} className="btn btn-primary">
                Gunakan foto ini
              </button>
            </>
          ) : (
            <>
              {cameraIds.length > 1 && (
                <button type="button" onClick={handleSwitchCamera} disabled={isStarting} className="btn btn-ghost">
                  Ganti kamera
                </button>
              )}
              <button
                type="button"
                onClick={handleSnap}
                disabled={Boolean(cameraError) || isStarting}
                className="btn btn-primary"
              >
                <svg className="w-5 h-5" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z" />
                </svg>
                Ambil foto
              </button>
            </>
          )}
        </div>
      </div>
      </div>
    </dialog>
  );
}
