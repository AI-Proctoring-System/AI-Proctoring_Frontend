'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { apiRequest } from '../utils/api';
import { useToast } from '../context/ToastContext';

export interface IdentityVerificationResult {
  verified: boolean;
  status: 'PENDING' | 'VERIFIED' | 'FAILED';
  matchPassed?: boolean;
  livenessPassed?: boolean | null;
  antispoofScore?: number | null;
  similarityScore?: number | null;
  faceMatchConfidence?: number | null;
  faceCount?: number;
  code?: string;
  reason?: string;
  extractedIdFaceUrl?: string | null;
  liveFaceImageUrl?: string | null;
  verificationAttempts?: number;
  models?: {
    arcface?: { distance: number; threshold: number; similarity: number; verified: boolean };
    facenet512?: { distance: number; threshold: number; similarity: number; verified: boolean };
  } | null;
}

interface ExtractIdResponse {
  success: boolean;
  code?: string;
  message?: string;
  extractedFaceImage?: string;
  idCardPreviewImage?: string;
  faceConfidence?: number;
  detectorUsed?: string;
  rotationApplied?: number;
  quality?: {
    sharpness: number;
    brightness: number;
    face_width: number;
    face_height: number;
    score: number;
    warnings: string[];
  };
}

interface IdentityVerificationStepProps {
  attemptId: string;
  cameraDeviceId?: string;
  initialVerification?: IdentityVerificationResult | null;
  onVerified: (result: IdentityVerificationResult) => void;
}

const ACCEPTED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const MAX_FILE_SIZE_BYTES = 12 * 1024 * 1024; // 12 MB

/**
 * Load an uploaded File into an HTMLImageElement (auto-handling EXIF orientation in modern browsers)
 * and downscale to max 1280px JPEG for fast, crisp upload to the AI service.
 */
async function readAndOptimizeImageFile(file: File, maxDim = 1280): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.max(img.width, img.height) > maxDim
          ? maxDim / Math.max(img.width, img.height)
          : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas context unavailable.');
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode the selected image file. Please choose a valid JPG, PNG, or WEBP image.'));
    };
    img.src = objectUrl;
  });
}

export default function IdentityVerificationStep({
  attemptId,
  cameraDeviceId,
  initialVerification,
  onVerified,
}: IdentityVerificationStepProps) {
  const { success: toastSuccess, error: toastError, warning: toastWarning } = useToast();

  // Sub-stages: 'ID_UPLOAD' -> 'ID_CONFIRM' -> 'LIVE_MATCH' -> 'VERIFIED'
  const [stage, setStage] = useState<'ID_UPLOAD' | 'ID_CONFIRM' | 'LIVE_MATCH' | 'VERIFIED'>(
    initialVerification?.status === 'VERIFIED' ? 'VERIFIED' : 'ID_UPLOAD'
  );

  // File upload state
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedIdDataUrl, setUploadedIdDataUrl] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Camera state (only active during LIVE_MATCH)
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRetryKey, setCameraRetryKey] = useState(0);

  // Shared processing state
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Extracted ID Card State
  const [extractedIdFace, setExtractedIdFace] = useState<string | null>(
    initialVerification?.extractedIdFaceUrl || null
  );
  const [idCardPreview, setIdCardPreview] = useState<string | null>(null);
  const [idExtractionMeta, setIdExtractionMeta] = useState<ExtractIdResponse | null>(null);
  const [extractionError, setExtractionError] = useState<string | null>(null);

  // Live Match Result State
  const [verifyResult, setVerifyResult] = useState<IdentityVerificationResult | null>(
    initialVerification || null
  );

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleRetryCamera = useCallback(() => {
    setCameraReady(false);
    setCameraError(null);
    setCameraRetryKey((k) => k + 1);
  }, []);

  // Only open live webcam during LIVE_MATCH stage
  useEffect(() => {
    let cancelled = false;

    if (stage !== 'LIVE_MATCH') {
      stopTracks();
      return;
    }

    async function initCamera() {
      try {
        stopTracks();

        const constraints: MediaStreamConstraints = {
          video: {
            deviceId: cameraDeviceId ? { exact: cameraDeviceId } : undefined,
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 24 },
          },
          audio: false,
        };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraError(null);
        setCameraReady(true);
      } catch (err) {
        if (cancelled) return;
        console.error('Failed to start camera for live face verification:', err);
        setCameraReady(false);
        setCameraError(
          'Unable to access your webcam. Please ensure camera permissions are granted and no other application is locking it.'
        );
      }
    }

    void initCamera();

    return () => {
      cancelled = true;
      stopTracks();
    };
  }, [stage, cameraDeviceId, cameraRetryKey, stopTracks]);

  // Capture a JPEG frame directly from the active live video element
  const captureFrame = useCallback((quality = 0.92, maxWidth = 960): string | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }
    const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(video, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  }, []);

  // Extract face portrait from an uploaded ID card image data URL
  const extractFromUploadedImage = useCallback(
    async (dataUrl: string) => {
      setIsProcessing(true);
      setExtractionError(null);
      setStatusMessage('Running RetinaFace detection & extracting portrait from your ID card...');

      try {
        const response = await apiRequest<ExtractIdResponse>(
          `verification/${attemptId}/id-card/extract`,
          {
            method: 'POST',
            body: JSON.stringify({
              image: dataUrl,
            }),
          }
        );

        if (response && response.success && response.extractedFaceImage) {
          setExtractedIdFace(response.extractedFaceImage);
          setIdCardPreview(response.idCardPreviewImage || dataUrl);
          setIdExtractionMeta(response);
          setStage('ID_CONFIRM');
          toastSuccess('ID card face extracted successfully! Confirm it looks clear to continue.');
        } else {
          const msg =
            response?.message ||
            'Could not detect a clear face photo on the uploaded ID card. Please upload a sharper, well-lit image.';
          setExtractionError(msg);
          toastWarning(msg);
        }
      } catch (err) {
        const msg = (err as Error).message || 'Failed to extract ID card photo.';
        setExtractionError(msg);
        toastError(msg);
      } finally {
        setIsProcessing(false);
        setStatusMessage('');
      }
    },
    [attemptId, toastError, toastSuccess, toastWarning]
  );

  // Handle file selection or drag-and-drop
  const handleFileSelected = useCallback(
    async (file: File | null) => {
      if (!file) return;

      if (!ACCEPTED_TYPES.includes(file.type.toLowerCase())) {
        const msg = 'Unsupported file format. Please upload a JPG, PNG, or WEBP image of your ID card.';
        setExtractionError(msg);
        toastError(msg);
        return;
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        const msg = 'Image file is too large (max 12 MB). Please upload a smaller image.';
        setExtractionError(msg);
        toastError(msg);
        return;
      }

      try {
        setExtractionError(null);
        setUploadedFileName(file.name);
        const optimizedDataUrl = await readAndOptimizeImageFile(file, 1280);
        setUploadedIdDataUrl(optimizedDataUrl);
        // Immediately extract the portrait face for fastest possible UX
        await extractFromUploadedImage(optimizedDataUrl);
      } catch (err) {
        const msg = (err as Error).message || 'Could not process the uploaded ID card image.';
        setExtractionError(msg);
        toastError(msg);
      }
    },
    [extractFromUploadedImage, toastError]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    void handleFileSelected(file);
    // Reset input value so selecting the same file again still triggers onChange
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (isProcessing) return;
    const file = e.dataTransfer.files?.[0] || null;
    void handleFileSelected(file);
  };

  // STAGE 2: Capture Sequential Live Frames & Verify Against Extracted ID Card Face
  const handleVerifyLiveFace = async () => {
    if (!videoRef.current || !cameraReady) {
      toastError('Live camera feed is not ready.');
      return;
    }

    setIsProcessing(true);
    setVerifyResult(null);
    setStatusMessage('Capturing live biometric frames for liveness analysis...');

    try {
      // Capture 3 sequential frames ~350ms apart for anti-replay micro-motion liveness
      const frame1 = captureFrame(0.92, 960);
      await new Promise((r) => setTimeout(r, 350));
      const frame2 = captureFrame(0.92, 960);
      await new Promise((r) => setTimeout(r, 350));
      const frame3 = captureFrame(0.92, 960);

      const primaryFrame = frame2 || frame1 || frame3;
      if (!primaryFrame) {
        throw new Error('Could not capture live webcam frame. Please try again.');
      }
      const extraFrames = [frame1, frame3].filter((f): f is string => Boolean(f));

      setStatusMessage(
        'Matching live face against ID card with ArcFace + FaceNet512 ensemble & MiniFASNet liveness...'
      );

      const response = await apiRequest<IdentityVerificationResult>(
        `verification/${attemptId}/identity/verify`,
        {
          method: 'POST',
          body: JSON.stringify({
            liveImage: primaryFrame,
            liveFrames: extraFrames,
            enforceLiveness: true,
          }),
        }
      );

      setVerifyResult(response);
      if (response.extractedIdFaceUrl) {
        setExtractedIdFace(response.extractedIdFaceUrl);
      }

      if (response.verified) {
        setStage('VERIFIED');
        toastSuccess(
          `Identity confirmed! Similarity: ${(response.similarityScore ?? 0).toFixed(1)}%`
        );
      } else {
        toastError(response.reason || 'Live face verification failed. Please try again.');
      }
    } catch (err) {
      const msg = (err as Error).message || 'Identity verification request failed.';
      toastError(msg);
      setVerifyResult({
        verified: false,
        status: 'FAILED',
        reason: msg,
      });
    } finally {
      setIsProcessing(false);
      setStatusMessage('');
    }
  };

  return (
    <div className="w-full max-w-2xl bg-white rounded-2xl border border-neutral-100 p-8 shadow-xs space-y-6">
      {/* Header & Progress Stepper */}
      <div className="text-center space-y-2">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand-green-light text-brand-green text-sm font-bold">
          3
        </span>
        <h2 className="text-xl font-bold text-neutral-900">AI Identity Verification</h2>
        <p className="text-xs text-neutral-500 max-w-md mx-auto">
          Upload a clear photo of your official ID card to extract your portrait, then match it live against your webcam using pretrained ArcFace + FaceNet512 models.
        </p>

        {/* Mini 2-stage indicator */}
        <div className="flex items-center justify-center gap-3 pt-3">
          <div
            className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-2xs font-bold border ${
              stage === 'ID_UPLOAD' || stage === 'ID_CONFIRM'
                ? 'bg-brand-green-light text-brand-green border-brand-green-border'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}
          >
            <span>1. Upload ID Card</span>
          </div>
          <span className="text-neutral-300 text-xs">→</span>
          <div
            className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-2xs font-bold border ${
              stage === 'VERIFIED'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : stage === 'LIVE_MATCH'
                  ? 'bg-brand-green-light text-brand-green border-brand-green-border'
                  : 'bg-neutral-50 text-neutral-400 border-neutral-200'
            }`}
          >
            <span>2. Live Face Match</span>
          </div>
        </div>
      </div>

      {cameraError && stage === 'LIVE_MATCH' && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 font-medium text-center space-y-2">
          <p>{cameraError}</p>
          <button
            type="button"
            onClick={handleRetryCamera}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
          >
            Retry Camera Access
          </button>
        </div>
      )}

      {/* ==================== STAGE 1: UPLOAD ID CARD FILE ==================== */}
      {stage === 'ID_UPLOAD' && (
        <div className="space-y-5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/webp"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isProcessing) setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            onClick={() => {
              if (!isProcessing) fileInputRef.current?.click();
            }}
            className={`relative rounded-2xl border-2 border-dashed p-8 text-center transition-all ${
              isProcessing
                ? 'border-brand-green-border bg-neutral-50 cursor-wait'
                : isDragOver
                  ? 'border-brand-green bg-brand-green-light/40 cursor-pointer'
                  : 'border-neutral-200 bg-neutral-50/50 hover:border-brand-green hover:bg-brand-green-light/20 cursor-pointer'
            }`}
          >
            {uploadedIdDataUrl ? (
              <div className="space-y-3">
                <div className="relative mx-auto max-w-sm rounded-xl overflow-hidden bg-neutral-900 border border-neutral-200">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={uploadedIdDataUrl}
                    alt="Uploaded ID card preview"
                    className="max-h-56 w-full object-contain mx-auto"
                  />
                  {isProcessing && (
                    <div className="absolute inset-0 bg-neutral-950/75 flex flex-col items-center justify-center gap-3 p-4">
                      <svg className="animate-spin h-8 w-8 text-emerald-400" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      <p className="text-xs font-semibold text-white max-w-xs">{statusMessage}</p>
                    </div>
                  )}
                </div>
                {uploadedFileName && (
                  <p className="text-xs font-semibold text-neutral-600 truncate">
                    {uploadedFileName}
                  </p>
                )}
                {!isProcessing && (
                  <p className="text-2xs font-semibold text-brand-green">
                    Click or drop another image to replace
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3 py-4">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-green-light text-brand-green">
                  <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.8"
                      d="M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3.001 3.001 0 00-2.83 2M15 11h3m-3 4h2"
                    />
                  </svg>
                </div>
                <div>
                  <p className="text-sm font-bold text-neutral-800">
                    Click to upload or drag &amp; drop your ID card photo
                  </p>
                  <p className="text-xs text-neutral-400 mt-1">
                    Supports JPG, PNG, or WEBP (max 12 MB)
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-neutral-50 border border-neutral-100 p-3.5 text-xs text-neutral-600 space-y-1">
            <p className="font-bold text-neutral-800">Guidelines for fast, accurate verification:</p>
            <ul className="list-disc pl-4 space-y-0.5 text-2xs">
              <li>Upload a clear front-side photo of your National ID, Passport, Driver&apos;s License, or Student ID.</li>
              <li>Ensure the portrait photo on the ID card is sharp, unobstructed, and well-lit with minimal glare.</li>
            </ul>
          </div>

          {extractionError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
              {extractionError}
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessing}
              className="flex-1 rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isProcessing
                ? 'Extracting ID Photo...'
                : uploadedIdDataUrl
                  ? 'Upload Different ID Card'
                  : 'Select ID Card Image'}
            </button>
            {uploadedIdDataUrl && !isProcessing && (
              <button
                type="button"
                onClick={() => void extractFromUploadedImage(uploadedIdDataUrl)}
                className="rounded-lg border border-neutral-200 bg-white py-2.5 px-4 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors cursor-pointer"
              >
                Retry Extraction
              </button>
            )}
          </div>
        </div>
      )}

      {/* ==================== STAGE 1B: CONFIRM EXTRACTED ID PHOTO ==================== */}
      {stage === 'ID_CONFIRM' && extractedIdFace && (
        <div className="space-y-5">
          <div className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-800">
                ID Card Portrait Extracted Successfully
              </span>
              {idExtractionMeta?.faceConfidence && (
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-2xs font-bold text-emerald-700">
                  Detection {(idExtractionMeta.faceConfidence * 100).toFixed(1)}%
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              {/* Extracted portrait */}
              <div className="flex flex-col items-center gap-2 bg-white rounded-xl p-4 border border-neutral-100">
                <span className="text-2xs font-bold uppercase text-neutral-400">
                  Extracted ID Face
                </span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={extractedIdFace}
                  alt="Extracted ID card portrait"
                  className="h-36 w-36 rounded-xl object-cover border-2 border-emerald-400 shadow-xs"
                />
                {idExtractionMeta?.quality && (
                  <span className="text-2xs font-semibold text-neutral-500">
                    Quality Score: {idExtractionMeta.quality.score}/100 ({idExtractionMeta.quality.face_width}×{idExtractionMeta.quality.face_height}px)
                  </span>
                )}
              </div>

              {/* Uploaded ID card preview */}
              <div className="flex flex-col items-center gap-2 bg-white rounded-xl p-4 border border-neutral-100">
                <span className="text-2xs font-bold uppercase text-neutral-400">
                  Uploaded ID Card
                </span>
                {idCardPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={idCardPreview}
                    alt="Uploaded ID card"
                    className="h-36 w-full rounded-lg object-contain bg-neutral-900"
                  />
                ) : (
                  <div className="h-36 w-full rounded-lg bg-neutral-100 flex items-center justify-center text-xs text-neutral-400">
                    ID Card Processed
                  </div>
                )}
                <span className="text-2xs text-neutral-500 font-medium">
                  Model: RetinaFace + ArcFace + FaceNet512
                </span>
              </div>
            </div>

            {idExtractionMeta?.quality?.warnings && idExtractionMeta.quality.warnings.length > 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-2xs text-amber-800 space-y-1">
                <p className="font-bold">Quality Advisory:</p>
                <ul className="list-disc pl-4">
                  {idExtractionMeta.quality.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setExtractionError(null);
                setUploadedIdDataUrl(null);
                setUploadedFileName(null);
                setStage('ID_UPLOAD');
              }}
              className="flex-1 rounded-lg border border-neutral-200 bg-white py-2.5 px-4 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors cursor-pointer"
            >
              Upload Different ID
            </button>
            <button
              type="button"
              onClick={() => {
                setVerifyResult(null);
                setCameraReady(false);
                setStage('LIVE_MATCH');
              }}
              className="flex-1 rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors cursor-pointer"
            >
              Confirm ID Photo &amp; Match Live Face
            </button>
          </div>
        </div>
      )}

      {/* ==================== STAGE 2: LIVE FACE MATCH ==================== */}
      {stage === 'LIVE_MATCH' && (
        <div className="space-y-5">
          <div className="relative aspect-video w-full rounded-xl bg-neutral-950 overflow-hidden border-2 border-neutral-800 shadow-inner">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover transform scale-x-[-1]"
            />

            {/* Oval face alignment guide */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-48 h-60 rounded-[50%] border-2 border-dashed border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.4)] relative">
                <div className="absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-neutral-900/85 px-3 py-1 text-2xs font-bold text-white border border-white/15">
                  Look Straight Into Camera
                </div>
              </div>
            </div>

            {/* Extracted ID Reference thumbnail in corner */}
            {extractedIdFace && (
              <div className="absolute top-3 left-3 bg-neutral-900/85 border border-white/20 rounded-xl p-1.5 flex items-center gap-2 backdrop-blur-xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={extractedIdFace}
                  alt="Reference ID face"
                  className="h-11 w-11 rounded-lg object-cover border border-emerald-400"
                />
                <div className="pr-2 text-left">
                  <span className="block text-[10px] font-bold uppercase text-emerald-400">
                    Reference ID
                  </span>
                  <span className="block text-[11px] font-semibold text-white">
                    Ready to Match
                  </span>
                </div>
              </div>
            )}

            {isProcessing && (
              <div className="absolute inset-0 bg-neutral-950/75 flex flex-col items-center justify-center gap-3 p-4 text-center">
                <svg className="animate-spin h-8 w-8 text-emerald-400" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                <p className="text-xs font-semibold text-white max-w-sm">{statusMessage}</p>
              </div>
            )}
          </div>

          {/* Failed Attempt Feedback */}
          {verifyResult && !verifyResult.verified && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-left space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-red-700">
                  Verification Failed ({verifyResult.code || 'MISMATCH'})
                </span>
                {typeof verifyResult.similarityScore === 'number' && (
                  <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-2xs font-bold text-red-700">
                    Similarity: {verifyResult.similarityScore.toFixed(1)}%
                  </span>
                )}
              </div>
              <p className="text-xs text-red-700 leading-relaxed">{verifyResult.reason}</p>
              {verifyResult.models && (
                <div className="flex flex-wrap gap-3 pt-1 text-[11px] font-semibold text-red-600/90">
                  {verifyResult.models.arcface && (
                    <span>
                      ArcFace: {verifyResult.models.arcface.similarity.toFixed(1)}%
                    </span>
                  )}
                  {verifyResult.models.facenet512 && (
                    <span>
                      FaceNet512: {verifyResult.models.facenet512.similarity.toFixed(1)}%
                    </span>
                  )}
                  <span>
                    Liveness: {verifyResult.livenessPassed ? 'PASSED' : 'FAILED'}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setVerifyResult(null);
                setStage('ID_UPLOAD');
              }}
              disabled={isProcessing}
              className="rounded-lg border border-neutral-200 bg-white py-2.5 px-4 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors disabled:opacity-50 cursor-pointer"
            >
              Upload Different ID
            </button>
            <button
              type="button"
              onClick={handleVerifyLiveFace}
              disabled={!cameraReady || isProcessing}
              className="flex-1 rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isProcessing ? 'Verifying Live Identity...' : 'Verify My Face Live'}
            </button>
          </div>
        </div>
      )}

      {/* ==================== STAGE 3: VERIFIED SUCCESS ==================== */}
      {stage === 'VERIFIED' && verifyResult && (
        <div className="space-y-6">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-6 space-y-5">
            <div className="flex items-center justify-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <div className="text-left">
                <h3 className="text-base font-bold text-emerald-900">
                  Identity Verified Successfully
                </h3>
                <p className="text-xs text-emerald-700 font-medium">
                  Live camera face matches the extracted ID card photo.
                </p>
              </div>
            </div>

            {/* Side-by-side comparison */}
            {(extractedIdFace || verifyResult.liveFaceImageUrl) && (
              <div className="flex items-center justify-center gap-6 py-2">
                {extractedIdFace && (
                  <div className="text-center space-y-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={extractedIdFace}
                      alt="ID card face"
                      className="h-24 w-24 rounded-xl object-cover border-2 border-emerald-500 shadow-xs mx-auto"
                    />
                    <span className="block text-2xs font-bold uppercase text-neutral-500">
                      ID Card Photo
                    </span>
                  </div>
                )}

                <div className="flex flex-col items-center gap-1">
                  <span className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white shadow-xs">
                    {(verifyResult.similarityScore ?? 0).toFixed(1)}% MATCH
                  </span>
                  <span className="text-[10px] font-bold text-emerald-700 uppercase">
                    Same Person
                  </span>
                </div>

                {verifyResult.liveFaceImageUrl && (
                  <div className="text-center space-y-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={verifyResult.liveFaceImageUrl}
                      alt="Live verified face"
                      className="h-24 w-24 rounded-xl object-cover border-2 border-emerald-500 shadow-xs mx-auto"
                    />
                    <span className="block text-2xs font-bold uppercase text-neutral-500">
                      Live Camera
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Biometric Metrics Grid */}
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg bg-white p-3 border border-emerald-100">
                <span className="block text-[10px] font-bold uppercase text-neutral-400">
                  Similarity Score
                </span>
                <span className="text-sm font-extrabold text-emerald-700">
                  {(verifyResult.similarityScore ?? 0).toFixed(1)}%
                </span>
              </div>
              <div className="rounded-lg bg-white p-3 border border-emerald-100">
                <span className="block text-[10px] font-bold uppercase text-neutral-400">
                  Confidence
                </span>
                <span className="text-sm font-extrabold text-emerald-700">
                  {(verifyResult.faceMatchConfidence ?? 0).toFixed(1)}%
                </span>
              </div>
              <div className="rounded-lg bg-white p-3 border border-emerald-100">
                <span className="block text-[10px] font-bold uppercase text-neutral-400">
                  Liveness Check
                </span>
                <span className="text-sm font-extrabold text-emerald-700">
                  {verifyResult.livenessPassed ? 'PASSED' : 'CHECKED'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onVerified(verifyResult)}
            className="w-full rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors cursor-pointer"
          >
            Proceed to 360° Room Scan
          </button>
        </div>
      )}
    </div>
  );
}
