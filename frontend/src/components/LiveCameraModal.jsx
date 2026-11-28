import React, { useEffect, useRef, useState } from "react";

/**
 * Menyisipkan header JPEG EXIF DateTimeOriginal (waktu saat ini)
 * agar foto tangkapan kamera live lolos validasi kesegaran < 24 jam di backend.
 */
function injectCurrentExifTimestamp(jpegBytes) {
  if (jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) return jpegBytes;

  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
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
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [facingMode, setFacingMode] = useState("environment");
  const [isMirrored, setIsMirrored] = useState(true);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [capturedFile, setCapturedFile] = useState(null);
  const [cameraError, setCameraError] = useState("");
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      setPreviewUrl(null);
      setCapturedFile(null);
      setCameraError("");
      return;
    }
    startCamera(facingMode);
    return () => stopStream();
  }, [isOpen, facingMode]);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const startCamera = async (mode) => {
    setIsStarting(true);
    setCameraError("");
    stopStream();
    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      const label = (track?.label || "").toLowerCase();
      const isBackCam = settings.facingMode === "environment" || /back|rear|belakang/.test(label);
      setIsMirrored(!isBackCam);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch (err) {
      setCameraError(
        "Kamera tidak dapat diakses. Pastikan izin kamera pada browser diizinkan dan tidak dipakai aplikasi lain."
      );
    } finally {
      setIsStarting(false);
    }
  };

  const handleSnap = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    canvas.width = vw;
    canvas.height = vh;

    const ctx = canvas.getContext("2d");
    ctx.save();
    if (isMirrored) {
      ctx.translate(vw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, vw, vh);
    ctx.restore();

    canvas.toBlob(
      async (blob) => {
        if (!blob) return;
        const rawBytes = new Uint8Array(await blob.arrayBuffer());
        const exifBytes = injectCurrentExifTimestamp(rawBytes);
        const finalBlob = new Blob([exifBytes], { type: "image/jpeg" });
        const file = new File([finalBlob], `reportloop_live_${Date.now()}.jpg`, {
          type: "image/jpeg",
          lastModified: Date.now(),
        });
        setCapturedFile(file);
        setPreviewUrl(URL.createObjectURL(finalBlob));
        stopStream();
      },
      "image/jpeg",
      0.92
    );
  };

  const handleRetake = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setCapturedFile(null);
    startCamera(facingMode);
  };

  const handleConfirm = () => {
    if (capturedFile) {
      onCapture(capturedFile);
    }
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center bg-slate-950/90 backdrop-blur-md p-4">
      <div className="relative w-full max-w-xl overflow-hidden rounded-3xl border border-indigo-400/30 bg-slate-900 shadow-2xl">
        {/* Header ala Gemini */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-gradient-to-r from-sky-400 via-blue-500 to-purple-500" />
            <h3 className="text-sm font-semibold text-white">
              Kamera Live ReportLoop
            </h3>
            <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300 border border-sky-400/30">
              EXIF Real-Time
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            Tutup
          </button>
        </div>

        {/* Viewport Kamera dengan Bingkai Sudut Bercahaya Ala Gemini */}
        <div className="relative aspect-[4/3] w-full bg-black overflow-hidden">
          {cameraError ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <p className="text-sm text-rose-300 mb-3">{cameraError}</p>
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
              >
                Coba Nyalakan Kamera Lagi
              </button>
            </div>
          ) : previewUrl ? (
            <img
              src={previewUrl}
              alt="Hasil foto live"
              className={`h-full w-full object-cover ${isMirrored ? "-scale-x-100" : ""}`}
            />
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
          )}

          {/* Overlay Bingkai Gemini (4 Sudut Rounded + Glow + Reticle Tengah) */}
          {!cameraError && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-7 sm:p-10">
              <div className="relative h-full w-full rounded-2xl shadow-[0_0_0_9999px_rgba(2,6,23,0.42)]">
                {/* Sudut Kiri Atas */}
                <div className="absolute -left-1 -top-1 h-11 w-11 rounded-tl-3xl border-l-[4px] border-t-[4px] border-sky-400 drop-shadow-[0_0_10px_rgba(56,189,248,0.85)]" />
                {/* Sudut Kanan Atas */}
                <div className="absolute -right-1 -top-1 h-11 w-11 rounded-tr-3xl border-r-[4px] border-t-[4px] border-blue-400 drop-shadow-[0_0_10px_rgba(96,165,250,0.85)]" />
                {/* Sudut Kiri Bawah */}
                <div className="absolute -bottom-1 -left-1 h-11 w-11 rounded-bl-3xl border-b-[4px] border-l-[4px] border-indigo-400 drop-shadow-[0_0_10px_rgba(129,140,248,0.85)]" />
                {/* Sudut Kanan Bawah */}
                <div className="absolute -bottom-1 -right-1 h-11 w-11 rounded-br-3xl border-b-[4px] border-r-[4px] border-purple-400 drop-shadow-[0_0_10px_rgba(192,132,252,0.85)]" />

                {/* Garis bantu tipis & titik fokus tengah */}
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="h-6 w-6 rounded-full border border-sky-300/50 bg-sky-400/10" />
                </div>

                {/* Label panduan di bagian bawah bingkai */}
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/15 bg-slate-950/75 px-3.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-md">
                  {previewUrl
                    ? "Periksa kejelasan objek kerusakan sebelum dikirim"
                    : isStarting
                    ? "Menyiapkan kamera..."
                    : "Posisikan fasilitas kampus yang rusak di dalam bingkai"}
                </div>
              </div>
            </div>
          )}

          <canvas ref={canvasRef} className="hidden" />
        </div>

        {/* Tombol Kontrol Kamera */}
        <div className="flex items-center justify-between gap-3 bg-slate-900 px-5 py-4">
          {!previewUrl ? (
            <>
              <button
                type="button"
                onClick={() =>
                  setFacingMode((prev) => (prev === "environment" ? "user" : "environment"))
                }
                className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Ganti Kamera
              </button>

              <button
                type="button"
                disabled={Boolean(cameraError) || isStarting}
                onClick={handleSnap}
                className="flex items-center gap-2 rounded-full bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-500/30 hover:brightness-110 disabled:opacity-40"
              >
                <span className="h-3 w-3 rounded-full bg-white" />
                Jepret Foto
              </button>

              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 px-3.5 py-2.5 text-xs font-medium text-slate-400 hover:text-white"
              >
                Batal
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleRetake}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                Foto Ulang
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-6 py-2.5 text-xs font-semibold text-white shadow-lg shadow-emerald-500/25 hover:brightness-110"
              >
                Gunakan Foto Ini
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
