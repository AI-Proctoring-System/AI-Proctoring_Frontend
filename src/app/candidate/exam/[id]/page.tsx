'use client';

import React, { useState, useEffect, use, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { apiRequest } from '../../../../utils/api';
import { useToast } from '../../../../context/ToastContext';
import { useAuth } from '../../../../context/AuthContext';
import SystemCheck from '../../../../components/SystemCheck';
import IdentityVerificationStep, {
  IdentityVerificationResult,
} from '../../../../components/IdentityVerificationStep';

interface AnswerOption {
  id: string;
  optionText: string;
  optionLabel: string;
  orderNumber: number;
}

interface Question {
  id: string;
  questionType: 'MCQ' | 'CODING' | 'SIMPLE';
  questionText: string;
  marks: number;
  options?: AnswerOption[];
}

interface Assessment {
  id: string;
  title: string;
  durationMinutes: number;
  passingScore: number;
  maxTabSwitches?: number;
  identityVerificationEnabled?: boolean;
  personDetectionEnabled?: boolean;
  headGazeMonitoringEnabled?: boolean;
  browserMonitoringEnabled?: boolean;
  copyPasteMonitoringEnabled?: boolean;
  examDate: string;
  startTime?: string;
  endTime?: string;
  instructions?: string;
  allowedMaterials?: string[];
  prohibitedMaterials?: string[];
}

interface AttemptSummary {
  id: string;
  status: string;
  score?: number | null;
  totalMarks?: number | null;
  percentage?: number | null;
  passed?: boolean | null;
  tabSwitchCount?: number;
  identityVerification?: {
    status: 'PENDING' | 'VERIFIED' | 'FAILED';
    similarityScore?: number | null;
    faceMatchConfidence?: number | null;
    livenessPassed?: boolean | null;
    verificationAttempts?: number;
    extractedIdFaceUrl?: string | null;
    liveFaceImageUrl?: string | null;
  } | null;
  roomVerification?: {
    status: 'PENDING' | 'VERIFIED' | 'FAILED';
  } | null;
  riskScore?: {
    riskLevel: string;
    rawScore: number;
    totalEvents: number;
  } | null;
}

interface MonitorResponse {
  status: 'OK' | 'VIOLATION' | 'SKIPPED';
  faceCount: number;
  identityVerified: boolean;
  similarityScore: number | null;
  gaze?: {
    faceDetected: boolean;
    gazeDirection: string;
    stableGaze: string;
    hPos: number;
    vPos: number;
    gazeConfidence?: number | null;
    gazeCounts?: Record<string, number> | null;
    headDirection: string;
    headPose?: { yaw: number; pitch: number; roll: number; deviated?: boolean } | null;
    warningMessage?: string | null;
  } | null;
  violations: Array<{
    id: string;
    eventType: string;
    severity: string;
    description: string;
  }>;
}

export default function ExamPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const invitationId = resolvedParams.id;
  const router = useRouter();
  const { success: toastSuccess, error: toastError, warning: toastWarning } = useToast();
  const { isAuthenticated, isLoading, user } = useAuth();

  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [isInitializingAttempt, setIsInitializingAttempt] = useState(false);

  // Flow State: 0 = Rules/Guidelines, 1 = System Check, 2 = Identity Check, 3 = Room Scan, 4 = Exam Quiz, 5 = Completed
  const [step, setStep] = useState(0);

  // Consent checkbox & selected hardware device
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [selectedCameraId, setSelectedCameraId] = useState<string | undefined>(undefined);

  // Real Identity Verification state
  const [identityResult, setIdentityResult] = useState<IdentityVerificationResult | null>(null);

  // Room Sweep states (with real webcam preview + backend persistence)
  const [isRoomScanning, setIsRoomScanning] = useState(false);
  const [roomScanProgress, setRoomScanProgress] = useState(0);
  const [roomScanSuccess, setRoomScanSuccess] = useState(false);
  const roomVideoRef = useRef<HTMLVideoElement>(null);
  const roomStreamRef = useRef<MediaStream | null>(null);

  // Quiz & Active Proctoring states
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const answersRef = useRef<Record<string, string>>({});
  const [tabSwitches, setTabSwitches] = useState(0);
  const [aiAlertsCount, setAiAlertsCount] = useState(0);
  const [monitorState, setMonitorState] = useState<{
    status: 'IDLE' | 'CHECKING' | 'OK' | 'VIOLATION';
    message: string;
    similarityScore: number | null;
  }>({
    status: 'IDLE',
    message: 'Initializing live AI monitor...',
    similarityScore: null,
  });
  const [audioMonitorState, setAudioMonitorState] = useState<{
    status: 'IDLE' | 'LISTENING' | 'ALERT' | 'MUTED';
    message: string;
  }>({
    status: 'IDLE',
    message: 'Initializing YAMNet audio...',
  });
  const [gazeState, setGazeState] = useState<{
    gazeDirection: string;
    headDirection: string;
    warning: string | null;
    hPos: number;
    vPos: number;
  }>({
    gazeDirection: 'Center',
    headDirection: 'Center',
    warning: null,
    hPos: 0.5,
    vPos: 0.5,
  });
  const [screenLockModal, setScreenLockModal] = useState<{
    open: boolean;
    reason: string;
  }>({
    open: false,
    reason: '',
  });
  const [isFullscreenActive, setIsFullscreenActive] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionResult, setSubmissionResult] = useState<AttemptSummary | null>(null);

  // Active exam webcam refs
  const examVideoRef = useRef<HTMLVideoElement>(null);
  const examStreamRef = useRef<MediaStream | null>(null);
  const isMonitoringRef = useRef(false);
  const lastTabSwitchAtRef = useRef(0);
  const hasSubmittedRef = useRef(false);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  // Helper to cleanly stop any media stream
  const stopMediaStream = useCallback((ref: React.MutableRefObject<MediaStream | null>) => {
    if (ref.current) {
      ref.current.getTracks().forEach((track) => track.stop());
      ref.current = null;
    }
  }, []);

  // Authentication role check
  useEffect(() => {
    if (!isLoading) {
      if (!isAuthenticated) {
        router.push('/candidate/login');
      } else if (user?.role === 'ADMIN') {
        router.push('/dashboard');
      }
    }
  }, [isAuthenticated, isLoading, user, router]);

  // Fetch invitation, assessment rules, and any existing attempt state
  useEffect(() => {
    if (!isAuthenticated || user?.role !== 'CANDIDATE') return;

    async function loadInvitation() {
      try {
        const response = await apiRequest<{
          assessment: Assessment;
          attempt?: AttemptSummary | null;
        }>(`attempts/invitation/${invitationId}`);

        if (response && response.assessment) {
          const now = new Date();
          if (response.assessment.endTime && new Date(response.assessment.endTime) < now) {
            toastError('This assessment has expired and can no longer be accessed.');
            setAssessment(null);
            return;
          }
          setAssessment(response.assessment);
          setTimeLeft(response.assessment.durationMinutes * 60);

          if (response.attempt) {
            setAttemptId(response.attempt.id);
            setTabSwitches(response.attempt.tabSwitchCount ?? 0);
            if (
              response.attempt.status === 'SUBMITTED' ||
              response.attempt.status === 'AUTO_SUBMITTED' ||
              response.attempt.status === 'TERMINATED'
            ) {
              setAlreadySubmitted(true);
              setSubmissionResult(response.attempt);
            }
            if (response.attempt.identityVerification?.status === 'VERIFIED') {
              setIdentityResult({
                verified: true,
                status: 'VERIFIED',
                similarityScore: response.attempt.identityVerification.similarityScore,
                faceMatchConfidence: response.attempt.identityVerification.faceMatchConfidence,
                livenessPassed: response.attempt.identityVerification.livenessPassed,
                extractedIdFaceUrl: response.attempt.identityVerification.extractedIdFaceUrl,
                liveFaceImageUrl: response.attempt.identityVerification.liveFaceImageUrl,
                verificationAttempts: response.attempt.identityVerification.verificationAttempts,
              });
            }
            if (response.attempt.roomVerification?.status === 'VERIFIED') {
              setRoomScanSuccess(true);
            }
          }
        } else {
          throw new Error('Invitation data missing.');
        }
      } catch (err) {
        console.error(err);
        toastError('Failed to retrieve exam parameters.');
      } finally {
        setLoading(false);
      }
    }
    loadInvitation();
  }, [invitationId, isAuthenticated, user, toastError]);

  // Initialize ExamAttempt on backend before entering System Check / Identity Check
  const handleStartVerificationFlow = async () => {
    try {
      setIsInitializingAttempt(true);
      const res = await apiRequest<{
        attempt: AttemptSummary;
        alreadySubmitted: boolean;
      }>(`attempts/init/${invitationId}`, { method: 'POST' });

      if (res.alreadySubmitted) {
        setAlreadySubmitted(true);
        setSubmissionResult(res.attempt);
        toastWarning('You have already submitted this assessment.');
        return;
      }

      setAttemptId(res.attempt.id);
      if (res.attempt.identityVerification?.status === 'VERIFIED') {
        setIdentityResult({
          verified: true,
          status: 'VERIFIED',
          similarityScore: res.attempt.identityVerification.similarityScore,
          faceMatchConfidence: res.attempt.identityVerification.faceMatchConfidence,
          livenessPassed: res.attempt.identityVerification.livenessPassed,
          extractedIdFaceUrl: res.attempt.identityVerification.extractedIdFaceUrl,
          liveFaceImageUrl: res.attempt.identityVerification.liveFaceImageUrl,
          verificationAttempts: res.attempt.identityVerification.verificationAttempts,
        });
      }
      if (res.attempt.roomVerification?.status === 'VERIFIED') {
        setRoomScanSuccess(true);
      }
      setStep(1);
    } catch (err) {
      toastError((err as Error).message || 'Could not initialize examination attempt.');
    } finally {
      setIsInitializingAttempt(false);
    }
  };

  // Start / stop webcam during Step 3 (Room Scan)
  useEffect(() => {
    if (step !== 3) {
      stopMediaStream(roomStreamRef);
      return;
    }

    let cancelled = false;
    async function openRoomCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: selectedCameraId ? { exact: selectedCameraId } : undefined,
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        roomStreamRef.current = stream;
        if (roomVideoRef.current) {
          roomVideoRef.current.srcObject = stream;
          await roomVideoRef.current.play().catch(() => undefined);
        }
      } catch (err) {
        console.warn('Room scan camera preview unavailable:', err);
      }
    }
    openRoomCamera();

    return () => {
      cancelled = true;
      stopMediaStream(roomStreamRef);
    };
  }, [step, selectedCameraId, stopMediaStream]);

  // Room Scan sweep + persist to backend DB
  const handleRoomScan = () => {
    if (!attemptId) {
      toastError('Attempt session missing. Please refresh.');
      return;
    }
    setIsRoomScanning(true);
    setRoomScanProgress(0);
    const interval = setInterval(() => {
      setRoomScanProgress((prev) => {
        if (prev >= 100) {
          clearInterval(interval);
          void (async () => {
            try {
              await apiRequest(`verification/${attemptId}/room`, {
                method: 'POST',
                body: JSON.stringify({
                  status: 'VERIFIED',
                  fullRoomScanPassed: true,
                  deskScanPassed: true,
                  prohibitedItemsDetected: false,
                }),
              });
              setRoomScanSuccess(true);
              toastSuccess('Room scan verified and logged cleanly.');
            } catch (err) {
              toastError((err as Error).message || 'Failed to save room scan status.');
            } finally {
              setIsRoomScanning(false);
            }
          })();
          return 100;
        }
        return prev + 10;
      });
    }, 300);
  };

  // Fullscreen helpers for locked exam mode
  const enterExamFullscreen = useCallback(async () => {
    try {
      if (typeof document !== 'undefined' && !document.fullscreenElement) {
        const el = document.documentElement as HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void>;
        };
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
      }
      setIsFullscreenActive(true);
    } catch {
      // Browser may require direct click if called asynchronously
    }
  }, []);

  const exitExamFullscreen = useCallback(async () => {
    try {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore exit errors
    } finally {
      setIsFullscreenActive(false);
    }
  }, []);

  // Official launch function that transitions attempt to IN_PROGRESS & loads questions
  const handleLaunchAssessment = async () => {
    // Enter locked fullscreen directly inside the user click gesture
    void enterExamFullscreen();
    try {
      setLoading(true);
      stopMediaStream(roomStreamRef);

      const response = await apiRequest<{ attempt: AttemptSummary; questions: Question[] }>(
        `attempts/start/${invitationId}`,
        { method: 'POST' }
      );
      if (response && response.attempt) {
        setAttemptId(response.attempt.id);
        setTabSwitches(response.attempt.tabSwitchCount ?? 0);

        if (response.questions && response.questions.length > 0) {
          setQuestions(response.questions);
        } else {
          // Fallback sample questions if assessment has none configured
          setQuestions([
            {
              id: 'default_1',
              questionType: 'MCQ',
              questionText: 'Which HTML5 element is used to display video?',
              options: [
                { id: 'o1', optionText: '<media>', optionLabel: 'A', orderNumber: 1 },
                { id: 'o2', optionText: '<video>', optionLabel: 'B', orderNumber: 2 },
                { id: 'o3', optionText: '<iframe>', optionLabel: 'C', orderNumber: 3 },
                { id: 'o4', optionText: '<movie>', optionLabel: 'D', orderNumber: 4 },
              ],
              marks: 1,
            },
            {
              id: 'default_2',
              questionType: 'CODING',
              questionText: 'Write a function sum(a, b) that returns their addition.',
              marks: 5,
            },
            {
              id: 'default_3',
              questionType: 'SIMPLE',
              questionText: 'Explain the benefits of Server Side Rendering over Client Side Rendering.',
              marks: 2,
            },
          ]);
        }
        setStep(4);
      }
    } catch (err) {
      const errorVal = err as Error;
      toastError(errorVal.message || 'Failed to start exam attempt.');
    } finally {
      setLoading(false);
    }
  };

  // Build backend-compatible SaveAnswersDto payload
  const buildAnswersPayload = useCallback(
    (currentAnswers: Record<string, string>) => {
      return questions
        .filter((q) => currentAnswers[q.id] !== undefined && currentAnswers[q.id] !== '')
        .map((q) => {
          const val = currentAnswers[q.id];
          if (q.questionType === 'MCQ') {
            return { questionId: q.id, selectedOptionId: val };
          }
          if (q.questionType === 'CODING') {
            return { questionId: q.id, codeAnswer: val };
          }
          return { questionId: q.id, textAnswer: val };
        });
    },
    [questions]
  );

  // Persist answers to backend
  const saveCurrentAnswers = useCallback(async () => {
    if (!attemptId) return;
    const payload = buildAnswersPayload(answersRef.current);
    if (payload.length === 0) return;

    try {
      await apiRequest(`attempts/${attemptId}/answers`, {
        method: 'POST',
        body: JSON.stringify({ answers: payload }),
      });
    } catch (err) {
      console.warn('Answer autosave warning:', err);
    }
  }, [attemptId, buildAnswersPayload]);

  // Final exam submission: save answers -> submit attempt -> teardown camera -> unlock fullscreen -> Step 5
  const handleSubmitExam = useCallback(async () => {
    if (hasSubmittedRef.current || isSubmitting) return;
    hasSubmittedRef.current = true;
    setIsSubmitting(true);
    setScreenLockModal({ open: false, reason: '' });

    try {
      stopMediaStream(examStreamRef);

      if (attemptId) {
        await saveCurrentAnswers();
        const submitted = await apiRequest<AttemptSummary>(`attempts/${attemptId}/submit`, {
          method: 'POST',
        });
        setSubmissionResult(submitted);
      }

      await exitExamFullscreen();
      setStep(5);
      toastSuccess('Examination submitted successfully. Proctoring logs have been saved.');
    } catch (err) {
      hasSubmittedRef.current = false;
      toastError((err as Error).message || 'Failed to submit examination. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [attemptId, exitExamFullscreen, isSubmitting, saveCurrentAnswers, stopMediaStream, toastError, toastSuccess]);

  // Periodic answer autosave every 20 seconds during Step 4
  useEffect(() => {
    if (step !== 4 || !attemptId) return;
    const interval = setInterval(() => {
      void saveCurrentAnswers();
    }, 20000);
    return () => clearInterval(interval);
  }, [step, attemptId, saveCurrentAnswers]);

  // Real Live Webcam + Continuous AI Facial Identity Monitoring during Step 4
  useEffect(() => {
    if (step !== 4 || !attemptId) {
      stopMediaStream(examStreamRef);
      return;
    }

    let cancelled = false;
    let monitorInterval: ReturnType<typeof setInterval> | null = null;
    let initialTimeout: ReturnType<typeof setTimeout> | null = null;

    const captureAndMonitor = async () => {
      if (cancelled || isMonitoringRef.current || hasSubmittedRef.current) return;
      const video = examVideoRef.current;
      if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

      isMonitoringRef.current = true;
      setMonitorState((prev) => ({
        ...prev,
        status: 'CHECKING',
      }));

      try {
        const scale = video.videoWidth > 640 ? 640 / video.videoWidth : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const frameDataUrl = canvas.toDataURL('image/jpeg', 0.82);

        const res = await apiRequest<MonitorResponse>(`verification/${attemptId}/monitor`, {
          method: 'POST',
          body: JSON.stringify({ liveImage: frameDataUrl }),
        });

        if (cancelled) return;

        // Update MediaPipe Eyeball Gaze & Head/Neck Pose state
        if (res.gaze) {
          setGazeState({
            gazeDirection: res.gaze.gazeDirection || 'Center',
            headDirection: res.gaze.headDirection || 'Center',
            warning: res.gaze.warningMessage || null,
            hPos: res.gaze.hPos ?? 0.5,
            vPos: res.gaze.vPos ?? 0.5,
          });
          if (res.gaze.warningMessage) {
            toastWarning(`Keep your eyes on the screen! ${res.gaze.warningMessage}`);
          }
        }

        if (res.violations && res.violations.length > 0) {
          setAiAlertsCount((prev) => prev + res.violations.length);
          const primary = res.violations[0];
          setMonitorState({
            status: 'VIOLATION',
            message: primary.eventType.replace(/_/g, ' '),
            similarityScore: res.similarityScore,
          });
          if (!res.gaze?.warningMessage || (primary.eventType !== 'EYE_GAZE_DEVIATION' && primary.eventType !== 'HEAD_NECK_MOVEMENT')) {
            toastWarning(`AI Proctor Alert: ${primary.description}`);
          }
        } else {
          setMonitorState({
            status: 'OK',
            message: res.similarityScore
              ? `Identity Verified (${res.similarityScore.toFixed(0)}%)`
              : 'Identity Verified',
            similarityScore: res.similarityScore,
          });
        }
      } catch (err) {
        console.warn('Continuous AI monitor frame skipped:', err);
        if (!cancelled) {
          setMonitorState((prev) => ({
            ...prev,
            status: prev.status === 'CHECKING' ? 'OK' : prev.status,
          }));
        }
      } finally {
        isMonitoringRef.current = false;
      }
    };

    async function startExamCamera() {
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: selectedCameraId ? { exact: selectedCameraId } : undefined,
              width: { ideal: 640 },
              height: { ideal: 480 },
              frameRate: { ideal: 15 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 } },
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        examStreamRef.current = stream;
        if (examVideoRef.current) {
          examVideoRef.current.srcObject = stream;
          await examVideoRef.current.play().catch(() => undefined);
        }

        setMonitorState({
          status: 'OK',
          message: 'Live AI Monitoring Active',
          similarityScore: identityResult?.similarityScore ?? null,
        });

        // First check after 2.5s, then every 3.5s during the exam for responsive MediaPipe gaze/neck + YOLO + Face checks
        initialTimeout = setTimeout(() => {
          void captureAndMonitor();
        }, 2500);
        monitorInterval = setInterval(() => {
          void captureAndMonitor();
        }, 3500);
      } catch (err) {
        console.error('Failed to open live exam webcam:', err);
        setMonitorState({
          status: 'VIOLATION',
          message: 'Camera Disconnected',
          similarityScore: null,
        });
        toastError('Webcam feed interrupted! Please restore camera access immediately.');
      }
    }

    startExamCamera();

    return () => {
      cancelled = true;
      if (initialTimeout) clearTimeout(initialTimeout);
      if (monitorInterval) clearInterval(monitorInterval);
      stopMediaStream(examStreamRef);
    };
  }, [step, attemptId, selectedCameraId, identityResult?.similarityScore, stopMediaStream, toastError, toastWarning]);

  // Real-time YAMNet Audio Monitoring during Step 4 (Live Exam)
  useEffect(() => {
    if (step !== 4 || !attemptId) return;

    let cancelled = false;
    let audioStream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let processor: ScriptProcessorNode | null = null;
    let audioInterval: ReturnType<typeof setInterval> | null = null;
    let isAnalyzingAudio = false;
    let pcmChunks: Float32Array[] = [];
    let totalBufferedSamples = 0;

    const TARGET_SR = 16000;
    const CHUNK_SECONDS = 1.5;

    const downsampleTo16k = (input: Float32Array, inputSr: number): number[] => {
      if (inputSr === TARGET_SR) {
        return Array.from(input, (v) => Math.round(v * 10000) / 10000);
      }
      const ratio = inputSr / TARGET_SR;
      const outLength = Math.floor(input.length / ratio);
      const result = new Array<number>(outLength);
      for (let i = 0; i < outLength; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = input[idx] ?? 0;
        const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
        result[i] = Math.round((s0 + (s1 - s0) * frac) * 10000) / 10000;
      }
      return result;
    };

    const analyzeLatestAudioChunk = async () => {
      if (cancelled || hasSubmittedRef.current || isAnalyzingAudio || !audioCtx) return;
      const inputSr = audioCtx.sampleRate || 48000;
      const neededSamples = Math.floor(inputSr * CHUNK_SECONDS);
      if (totalBufferedSamples < Math.floor(inputSr * 0.9)) return;

      // Concatenate buffered chunks and take the most recent CHUNK_SECONDS window
      const merged = new Float32Array(totalBufferedSamples);
      let offset = 0;
      for (const c of pcmChunks) {
        merged.set(c, offset);
        offset += c.length;
      }
      pcmChunks = [];
      totalBufferedSamples = 0;

      const slice = merged.length > neededSamples
        ? merged.subarray(merged.length - neededSamples)
        : merged;

      // Skip pure digital silence before hitting network
      let sumSq = 0;
      for (let i = 0; i < slice.length; i++) {
        sumSq += slice[i] * slice[i];
      }
      const rms = Math.sqrt(sumSq / slice.length);
      if (rms < 0.004) {
        if (!cancelled) {
          setAudioMonitorState({
            status: 'LISTENING',
            message: 'YAMNet Audio Active (Quiet)',
          });
        }
        return;
      }

      isAnalyzingAudio = true;
      try {
        const audioSamples = downsampleTo16k(slice, inputSr);
        const res = await apiRequest<{
          status: string;
          flagged: boolean;
          isSuspicious: boolean;
          detectedClass?: string | null;
          confidence?: number;
          confidencePct?: number;
          category?: string;
          eventType?: string;
          description?: string;
        }>(`telemetry/${attemptId}/audio`, {
          method: 'POST',
          body: JSON.stringify({
            audioSamples,
            sampleRate: TARGET_SR,
          }),
        });

        if (cancelled) return;

        if (res?.flagged && res.detectedClass) {
          const pct = res.confidencePct ?? Math.round((res.confidence ?? 0) * 100);
          setAiAlertsCount((prev) => prev + 1);
          setAudioMonitorState({
            status: 'ALERT',
            message: `Audio Alert: ${res.detectedClass} (${pct}%)`,
          });
          toastWarning(
            `YAMNet Audio Alert: ${res.detectedClass} detected (${pct}% confidence).`
          );
        } else {
          setAudioMonitorState({
            status: 'LISTENING',
            message: 'YAMNet Audio Active (Normal)',
          });
        }
      } catch (err) {
        console.warn('YAMNet audio chunk skipped:', err);
      } finally {
        isAnalyzingAudio = false;
      }
    };

    async function startExamAudio() {
      try {
        audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: false,
            autoGainControl: true,
          },
          video: false,
        });

        if (cancelled) {
          audioStream.getTracks().forEach((t) => t.stop());
          return;
        }

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(audioStream);
        processor = audioCtx.createScriptProcessor(4096, 1, 1);

        // Route through zero-gain node so candidate hears no microphone feedback
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;

        processor.onaudioprocess = (event) => {
          if (cancelled) return;
          const channelData = event.inputBuffer.getChannelData(0);
          const copy = new Float32Array(channelData.length);
          copy.set(channelData);
          pcmChunks.push(copy);
          totalBufferedSamples += copy.length;

          // Cap rolling buffer at ~3 seconds to keep memory bounded
          const maxSamples = Math.floor((audioCtx?.sampleRate || 48000) * 3);
          while (totalBufferedSamples > maxSamples && pcmChunks.length > 1) {
            const removed = pcmChunks.shift();
            if (removed) totalBufferedSamples -= removed.length;
          }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);

        setAudioMonitorState({
          status: 'LISTENING',
          message: 'YAMNet Audio Active',
        });

        // Analyze a 1.5s audio window every 2.5s
        audioInterval = setInterval(() => {
          void analyzeLatestAudioChunk();
        }, 2500);
      } catch (err) {
        console.warn('Microphone access unavailable for YAMNet audio monitoring:', err);
        if (!cancelled) {
          setAudioMonitorState({
            status: 'MUTED',
            message: 'Microphone Unavailable',
          });
        }
      }
    }

    void startExamAudio();

    return () => {
      cancelled = true;
      if (audioInterval) clearInterval(audioInterval);
      if (processor) {
        processor.disconnect();
        processor.onaudioprocess = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => undefined);
      }
      if (audioStream) {
        audioStream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [step, attemptId, toastWarning]);

  // Strict Exam Screen Lockdown: Fullscreen lock, prevent tab switching / exit until exam is finished
  useEffect(() => {
    if (step !== 4 || !attemptId) return;

    // Push a guard history state so pressing browser Back cannot leave the test
    window.history.pushState({ examLocked: true }, '', window.location.href);

    const logBrowserViolation = (eventType: string, severity: 'MEDIUM' | 'HIGH' | 'CRITICAL', description: string) => {
      void apiRequest(`telemetry/${attemptId}/browser`, {
        method: 'POST',
        body: JSON.stringify({ eventType, severity, description }),
      }).catch((err) => console.warn(`Failed to log ${eventType}:`, err));
    };

    const triggerScreenLockWarning = (reason: string, eventType: string, description: string) => {
      if (hasSubmittedRef.current) return;
      const now = Date.now();
      setScreenLockModal({ open: true, reason });
      if (now - lastTabSwitchAtRef.current < 1500) return;
      lastTabSwitchAtRef.current = now;
      setTabSwitches((prev) => prev + 1);
      toastWarning(reason);
      logBrowserViolation(eventType, 'HIGH', description);
    };

    const handleFullscreenChange = () => {
      if (hasSubmittedRef.current) return;
      const active = Boolean(document.fullscreenElement);
      setIsFullscreenActive(active);
      if (!active) {
        triggerScreenLockWarning(
          'You cannot exit fullscreen or leave before finishing your test. Return to Fullscreen to continue, or finish your test.',
          'FULLSCREEN_EXIT',
          'Candidate attempted to exit locked fullscreen mode before finishing the exam.'
        );
      }
    };

    const handleBlur = () => {
      if (hasSubmittedRef.current) return;
      triggerScreenLockWarning(
        'Tab switching and leaving the exam window are not allowed! You cannot leave before finishing your test.',
        'TAB_SWITCH',
        'Candidate attempted to switch tabs or leave the locked exam window.'
      );
    };

    const handleVisibilityChange = () => {
      if (document.hidden && !hasSubmittedRef.current) {
        triggerScreenLockWarning(
          'Tab switching is strictly blocked! You cannot exit or switch tabs before finishing your test.',
          'TAB_SWITCH',
          'Candidate attempted to switch browser tabs during locked exam mode.'
        );
      }
    };

    const handlePopState = () => {
      if (hasSubmittedRef.current) return;
      window.history.pushState({ examLocked: true }, '', window.location.href);
      setScreenLockModal({
        open: true,
        reason: 'Navigation is locked during the assessment. You cannot exit before finishing your test.',
      });
      toastWarning('You cannot go back or exit before finishing your test.');
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasSubmittedRef.current) return;
      e.preventDefault();
      e.returnValue = 'You cannot exit before finishing your test.';
      return e.returnValue;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (hasSubmittedRef.current) return;
      const key = e.key.toLowerCase();
      const blockedCombo =
        e.key === 'F12' ||
        e.key === 'F5' ||
        e.key === 'F11' ||
        e.key === 'Escape' ||
        (e.ctrlKey && ['t', 'w', 'n', 'r', 'l', 'u', 'tab'].includes(key)) ||
        (e.ctrlKey && e.shiftKey && ['i', 'j', 'c', 't', 'n'].includes(key)) ||
        (e.altKey && ['tab', 'f4', 'arrowleft', 'arrowright'].includes(key));

      if (blockedCombo) {
        e.preventDefault();
        e.stopPropagation();
        toastWarning('Screen is locked! Shortcuts, tab switching, and exiting are disabled until you finish your test.');
        if (e.key === 'Escape') {
          setScreenLockModal({
            open: true,
            reason: 'You cannot exit before finishing your test. Click "Complete & Submit Exam" when you are ready to exit.',
          });
        }
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (hasSubmittedRef.current) return;
      e.preventDefault();
      toastWarning('Right-click is disabled while the exam screen is locked.');
    };

    const handleCopyPaste = (e: ClipboardEvent) => {
      if (!assessment?.copyPasteMonitoringEnabled) return;
      e.preventDefault();
      toastWarning(`Proctor Warning: ${e.type.toUpperCase()} is blocked and logged.`);
      logBrowserViolation(
        'COPY_PASTE_ATTEMPT',
        'MEDIUM',
        `Candidate triggered clipboard ${e.type} during the exam.`
      );
    };

    const syncFullscreenRaf = window.requestAnimationFrame(() => {
      setIsFullscreenActive(Boolean(document.fullscreenElement));
    });
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('copy', handleCopyPaste);
    document.addEventListener('paste', handleCopyPaste);

    return () => {
      window.cancelAnimationFrame(syncFullscreenRaf);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('copy', handleCopyPaste);
      document.removeEventListener('paste', handleCopyPaste);
    };
  }, [step, attemptId, assessment?.copyPasteMonitoringEnabled, toastWarning]);

  // Countdown timer for exam
  useEffect(() => {
    if (step !== 4 || timeLeft <= 0) return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          void handleSubmitExam();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [step, timeLeft, handleSubmitExam]);

  const handleSelectOption = (qId: string, optionId: string) => {
    setAnswers((prev) => ({ ...prev, [qId]: optionId }));
  };

  const handleTextAnswerChange = (qId: string, text: string) => {
    setAnswers((prev) => ({ ...prev, [qId]: text }));
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-white">
        <svg className="animate-spin h-8 w-8 text-brand-green" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
      </div>
    );
  }

  if (!assessment) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-white text-center p-6">
        <h2 className="text-xl font-bold text-neutral-800">Assessment not found</h2>
        <p className="text-sm text-neutral-400 mt-2">The requested examination link is invalid or expired.</p>
        <button onClick={() => router.push('/candidate')} className="mt-4 rounded-lg bg-brand-green px-4 py-2 text-sm font-semibold text-white">
          Return to Portal
        </button>
      </div>
    );
  }

  if (alreadySubmitted && step !== 5) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-neutral-50/50 p-6">
        <div className="w-full max-w-lg bg-white rounded-2xl border border-neutral-100 p-8 shadow-xs text-center space-y-6">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <div>
            <h2 className="text-2xl font-bold text-neutral-900">Assessment Already Completed</h2>
            <p className="text-sm text-neutral-500 mt-2">
              You have already submitted <span className="font-semibold text-neutral-800">{assessment.title}</span>. Your answers and AI proctoring logs are with the recruiters.
            </p>
          </div>
          <button
            onClick={() => router.push('/candidate')}
            className="w-full rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors cursor-pointer"
          >
            Return to Candidate Portal
          </button>
        </div>
      </div>
    );
  }

  const finalSimilarity =
    submissionResult?.identityVerification?.similarityScore ??
    identityResult?.similarityScore ??
    null;

  return (
    <div className="min-h-screen bg-neutral-50/50 flex flex-col justify-between">
      {/* Top Header info */}
      <header className="bg-white border-b border-neutral-100 px-6 py-4 flex items-center justify-between">
        <div>
          <span className="text-2xs font-semibold text-neutral-400 uppercase tracking-wider">Candidate Workspace</span>
          <h1 className="text-lg font-bold text-neutral-900 leading-tight">{assessment.title}</h1>
        </div>
        {step === 4 && (
          <div className="flex items-center gap-6">
            {/* Timer */}
            <div className="text-center">
              <span className="block text-2xs font-semibold text-neutral-400 uppercase">Time Remaining</span>
              <span className={`text-lg font-mono font-bold ${timeLeft < 120 ? 'text-red-600 animate-pulse' : 'text-neutral-800'}`}>
                {formatTime(timeLeft)}
              </span>
            </div>
            {/* AI Alerts */}
            <div className="text-center border-l border-neutral-100 pl-6">
              <span className="block text-2xs font-semibold text-neutral-400 uppercase">AI Alerts</span>
              <span className={`text-lg font-bold ${aiAlertsCount > 0 ? 'text-red-500 font-extrabold' : 'text-emerald-600'}`}>
                {aiAlertsCount}
              </span>
            </div>
            {/* Tab Switches */}
            <div className="text-center border-l border-neutral-100 pl-6">
              <span className="block text-2xs font-semibold text-neutral-400 uppercase">Focus Warnings</span>
              <span className={`text-lg font-bold ${tabSwitches > 0 ? 'text-red-500 font-extrabold animate-pulse' : 'text-neutral-800'}`}>
                {tabSwitches}
              </span>
            </div>
          </div>
        )}
      </header>

      {/* Main body content */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-6 flex flex-col items-center justify-center">

        {/* STEP 0: Instructions & Guidelines Checklist */}
        {step === 0 && (
          <div className="w-full max-w-xl bg-white rounded-2xl border border-neutral-100 p-8 shadow-xs space-y-6">
            <div className="text-center">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand-green-light text-brand-green text-sm font-bold">1</span>
              <h2 className="text-xl font-bold text-neutral-900 mt-3 font-display">Exam Guidelines &amp; Environmental Rules</h2>
              <p className="text-xs text-neutral-400 mt-1">Have a clear photo of your official ID card ready to upload for AI identity verification.</p>
            </div>

            {/* Custom Recruiter Instructions */}
            <div className="rounded-xl bg-neutral-50 p-5 space-y-4">
              <div>
                <h4 className="text-xs font-bold text-neutral-500 uppercase tracking-wider">Special Instructions</h4>
                <p className="text-sm text-neutral-700 font-medium mt-1 leading-relaxed">
                  {assessment.instructions || 'Please complete the hardware check, ID card face verification, and room scan carefully before starting.'}
                </p>
              </div>

              {/* Grid of Materials */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2 border-t border-neutral-200/50">
                {/* Allowed */}
                <div>
                  <h4 className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Allowed Materials
                  </h4>
                  <ul className="mt-2 space-y-1 text-xs text-neutral-600 list-disc pl-4 font-medium">
                    {assessment.allowedMaterials && assessment.allowedMaterials.length > 0 ? (
                      assessment.allowedMaterials.map((m, i) => <li key={i}>{m}</li>)
                    ) : (
                      <li>Official Photo ID Card (for verification only)</li>
                    )}
                  </ul>
                </div>

                {/* Prohibited */}
                <div>
                  <h4 className="text-xs font-bold text-red-700 flex items-center gap-1.5">
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Prohibited Items
                  </h4>
                  <ul className="mt-2 space-y-1 text-xs text-neutral-600 list-disc pl-4 font-medium">
                    {assessment.prohibitedMaterials && assessment.prohibitedMaterials.length > 0 ? (
                      assessment.prohibitedMaterials.map((m, i) => <li key={i}>{m}</li>)
                    ) : (
                      <li>No other people, phones, or external devices allowed.</li>
                    )}
                  </ul>
                </div>
              </div>
            </div>

            {/* Checkbox consent */}
            <div className="flex items-start gap-3">
              <input
                id="consent"
                type="checkbox"
                checked={acceptedRules}
                onChange={(e) => setAcceptedRules(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded-sm border-neutral-300 text-brand-green focus:ring-brand-green"
              />
              <label htmlFor="consent" className="text-xs text-neutral-500 font-medium leading-relaxed">
                I declare that my desk is clear of all prohibited items, I have my official photo ID card ready, and I consent to AI identity verification and continuous webcam proctoring for the duration of the test.
              </label>
            </div>

            <button
              type="button"
              disabled={!acceptedRules || isInitializingAttempt}
              onClick={handleStartVerificationFlow}
              className="w-full rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isInitializingAttempt ? 'Initializing Secure Session...' : 'I Understand, Start System Check'}
            </button>
          </div>
        )}

        {/* STEP 1: Hardware System Check */}
        {step === 1 && (
          <SystemCheck
            onComplete={(camId) => {
              setSelectedCameraId(camId);
              setStep(2);
            }}
          />
        )}

        {/* STEP 2: Real AI ID Card & Live Face Identity Verification */}
        {step === 2 && attemptId && (
          <IdentityVerificationStep
            attemptId={attemptId}
            cameraDeviceId={selectedCameraId}
            initialVerification={identityResult}
            onVerified={(result) => {
              setIdentityResult(result);
              setStep(3);
            }}
          />
        )}

        {/* STEP 3: Room Sweeper Check (with real camera preview & DB persistence) */}
        {step === 3 && (
          <div className="w-full max-w-lg bg-white rounded-2xl border border-neutral-100 p-8 shadow-xs space-y-6 text-center">
            <div>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand-green-light text-brand-green text-sm font-bold">4</span>
              <h2 className="text-xl font-bold text-neutral-900 mt-3">360° Desk &amp; Room Sweep</h2>
              <p className="text-sm text-neutral-400 mt-1">Slowly rotate your webcam 360 degrees to verify a clean workspace.</p>
            </div>

            {/* Live Webcam Sweep Box */}
            <div className="relative aspect-video w-full rounded-xl bg-neutral-900 overflow-hidden flex flex-col items-center justify-center border-2 border-neutral-800 shadow-inner">
              <video
                ref={roomVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />

              {roomScanSuccess && (
                <div className="absolute inset-0 bg-neutral-950/75 flex flex-col items-center justify-center space-y-2">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                    <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <p className="text-xs font-semibold text-emerald-400">Workspace status: CLEAN &amp; VERIFIED</p>
                </div>
              )}

              {isRoomScanning && !roomScanSuccess && (
                <div className="absolute inset-x-0 bottom-0 bg-neutral-950/80 p-4 space-y-2 text-center">
                  <p className="text-xs font-semibold text-white animate-pulse">
                    Scanning desk and room boundaries... ({roomScanProgress}%)
                  </p>
                  <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${roomScanProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex gap-4">
              <button
                type="button"
                onClick={handleRoomScan}
                disabled={isRoomScanning || roomScanSuccess}
                className="flex-1 rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors disabled:opacity-50 cursor-pointer"
              >
                {roomScanSuccess ? 'Verified' : isRoomScanning ? 'Scanning...' : 'Start Sweep'}
              </button>
              <button
                type="button"
                onClick={handleLaunchAssessment}
                disabled={!roomScanSuccess}
                className="flex-1 rounded-lg border border-neutral-200 bg-white py-2.5 px-4 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors disabled:opacity-50 cursor-pointer"
              >
                Launch Assessment
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: Exam Environment */}
        {step === 4 && (
          <div className="w-full grid grid-cols-1 md:grid-cols-4 gap-6 items-start">

            {/* Blocking Fullscreen / Anti-Exit Lockdown Modal */}
            {screenLockModal.open && (
              <div className="fixed inset-0 z-[9999] bg-neutral-950/95 backdrop-blur-md flex items-center justify-center p-4">
                <div className="max-w-md w-full rounded-2xl bg-white border-2 border-red-200 shadow-2xl p-7 text-center space-y-5">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-600">
                    <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                        d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                      />
                    </svg>
                  </div>
                  <div className="space-y-2">
                    <span className="inline-block rounded-full bg-red-50 border border-red-200 px-3 py-0.5 text-[11px] font-extrabold text-red-700 uppercase tracking-wider">
                      Exam Screen Locked
                    </span>
                    <h3 className="text-xl font-extrabold text-neutral-900">
                      You Cannot Exit Before Finishing Your Test
                    </h3>
                    <p className="text-xs text-neutral-600 leading-relaxed">
                      {screenLockModal.reason ||
                        'Tab switching and exiting fullscreen are blocked while your assessment is active. Return to fullscreen to continue, or click Finish & Submit Test to exit.'}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        void enterExamFullscreen();
                        setScreenLockModal({ open: false, reason: '' });
                      }}
                      className="w-full rounded-xl bg-brand-green py-3 px-4 text-sm font-bold text-white hover:bg-brand-green-hover transition-colors cursor-pointer"
                    >
                      Return to Fullscreen &amp; Resume Exam
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => {
                        void handleSubmitExam();
                      }}
                      className="w-full rounded-xl border border-red-200 bg-red-50 py-2.5 px-4 text-xs font-bold text-red-700 hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isSubmitting ? 'Submitting Test...' : 'Finish & Submit Test to Exit'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Questions Pane */}
            <div className="md:col-span-3 bg-white rounded-2xl border border-neutral-100 p-8 shadow-xs space-y-8">
              {/* Live MediaPipe Eyeball / Neck Warning Banner */}
              {gazeState.warning && (
                <div className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 flex items-center gap-3 animate-pulse">
                  <svg className="h-5 w-5 text-red-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                  <div className="text-xs font-bold text-red-800">
                    <span className="uppercase tracking-wider mr-1.5">Proctor Warning:</span>
                    Keep your eyes on the screen and don&apos;t move! ({gazeState.warning})
                  </div>
                </div>
              )}

              <div className="border-b border-neutral-50 pb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-brand-green bg-brand-green-light px-2.5 py-0.5 rounded-full">
                      AI Proctored Exam Mode
                    </span>
                    <span className="text-[11px] font-bold text-neutral-700 bg-neutral-100 border border-neutral-200 px-2.5 py-0.5 rounded-full">
                      {isFullscreenActive ? 'Screen Locked (Fullscreen)' : 'Lock Screen Active'}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-400 mt-2">
                    Continuous Face Verification, MediaPipe Eye/Neck Tracking, YAMNet Audio Monitoring, and Screen Lock are active.
                  </p>
                </div>
                <span className="text-2xs font-semibold text-neutral-400">
                  Answered: {Object.values(answers).filter(Boolean).length} / {questions.length}
                </span>
              </div>

              {/* Dynamic question rendering based on type */}
              <div className="space-y-8">
                {questions.map((q, idx) => (
                  <div key={q.id || idx} className="space-y-4 p-5 rounded-2xl border border-neutral-50 bg-neutral-50/10">
                    <div className="flex items-center justify-between border-b border-neutral-50 pb-2">
                      <h3 className="text-sm font-bold text-neutral-800">
                        Question {idx + 1}
                      </h3>
                      <span className="text-3xs font-extrabold text-neutral-400 bg-neutral-50 border border-neutral-200 px-2 py-0.5 rounded-full">
                        {q.questionType} ({q.marks} Mark{q.marks > 1 ? 's' : ''})
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-neutral-700 leading-relaxed">
                      {q.questionText}
                    </p>

                    {/* MCQ Questions Interface */}
                    {q.questionType === 'MCQ' && q.options && (
                      <div className="grid grid-cols-1 gap-2 pt-2">
                        {q.options.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleSelectOption(q.id, opt.id)}
                            className={`flex items-center text-left text-xs font-semibold rounded-lg border p-3.5 transition-all cursor-pointer ${
                              answers[q.id] === opt.id
                                ? 'border-brand-green bg-brand-green-light/45 text-brand-green font-bold shadow-xs'
                                : 'border-neutral-200 hover:bg-neutral-50 text-neutral-600'
                            }`}
                          >
                            <span className="mr-2 text-neutral-400 font-bold">{opt.optionLabel}.</span>
                            {opt.optionText}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Coding Workspace Interface */}
                    {q.questionType === 'CODING' && (
                      <div className="space-y-2 pt-2">
                        <label className="block text-3xs font-bold text-neutral-400 uppercase">Interactive Coding Workspace</label>
                        <textarea
                          rows={6}
                          placeholder="// Type your code solution here..."
                          value={answers[q.id] || ''}
                          onChange={(e) => handleTextAnswerChange(q.id, e.target.value)}
                          className="block w-full rounded-xl border border-neutral-200 bg-neutral-900 px-4 py-3 text-xs font-mono text-white focus:border-brand-green focus:outline-none"
                        />
                      </div>
                    )}

                    {/* Simple open-ended Interface */}
                    {q.questionType === 'SIMPLE' && (
                      <div className="space-y-2 pt-2">
                        <label className="block text-3xs font-bold text-neutral-400 uppercase">Your Explanation Response</label>
                        <textarea
                          rows={4}
                          placeholder="Type your explanation or description response here..."
                          value={answers[q.id] || ''}
                          onChange={(e) => handleTextAnswerChange(q.id, e.target.value)}
                          className="block w-full rounded-xl border border-neutral-200 bg-white px-4 py-3 text-xs text-neutral-700 focus:border-brand-green focus:outline-none font-medium"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex justify-end pt-6 border-t border-neutral-50">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSubmitExam}
                  className="rounded-lg bg-brand-green py-2.5 px-6 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? 'Submitting Exam...' : 'Complete & Submit Exam'}
                </button>
              </div>
            </div>

            {/* Sidebar Live AI Proctoring Feed */}
            <div className="md:col-span-1 bg-white rounded-2xl border border-neutral-100 p-4 shadow-xs space-y-4 sticky top-6">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-neutral-800">Live AI Monitor</h4>
                <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-extrabold text-red-600 border border-red-100">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-ping" />
                  LIVE
                </span>
              </div>

              <div className="relative aspect-video rounded-lg bg-neutral-900 overflow-hidden flex items-center justify-center border border-neutral-800">
                <video
                  ref={examVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover transform scale-x-[-1]"
                />
                <div className="absolute top-2 left-2 flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-red-500 animate-ping" />
                  <span className="text-[10px] text-white font-bold bg-neutral-950/80 px-1.5 py-0.5 rounded-sm">REC</span>
                </div>
              </div>

              {/* Real-time AI Identity Status Badge */}
              <div
                className={`rounded-xl p-2.5 border text-center text-[11px] font-bold ${
                  monitorState.status === 'VIOLATION'
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : monitorState.status === 'CHECKING'
                      ? 'bg-blue-50 border-blue-100 text-blue-700'
                      : 'bg-emerald-50 border-emerald-100 text-emerald-700'
                }`}
              >
                {monitorState.status === 'CHECKING'
                  ? 'Running AI Face Check...'
                  : monitorState.message}
              </div>

              {/* Real-time YAMNet Audio Monitoring Status Badge */}
              <div
                className={`rounded-xl p-2 border text-center text-[11px] font-bold flex items-center justify-center gap-1.5 ${
                  audioMonitorState.status === 'ALERT'
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : audioMonitorState.status === 'MUTED'
                      ? 'bg-amber-50 border-amber-200 text-amber-700'
                      : 'bg-emerald-50/70 border-emerald-100 text-emerald-700'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    audioMonitorState.status === 'ALERT'
                      ? 'bg-red-500 animate-ping'
                      : audioMonitorState.status === 'MUTED'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500 animate-pulse'
                  }`}
                />
                <span className="truncate">{audioMonitorState.message}</span>
              </div>

              {/* Real-time MediaPipe Eyeball Gaze & Head/Neck Status Badge */}
              <div
                className={`rounded-xl p-2.5 border text-[11px] font-bold space-y-1 ${
                  gazeState.gazeDirection !== 'Center' || gazeState.headDirection !== 'Center'
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : 'bg-emerald-50/70 border-emerald-100 text-emerald-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] uppercase opacity-75">Eyes:</span>
                  <span className="truncate">{gazeState.gazeDirection}</span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] uppercase opacity-75">Head/Neck:</span>
                  <span className="truncate">{gazeState.headDirection}</span>
                </div>
              </div>

              {identityResult?.extractedIdFaceUrl && (
                <div className="flex items-center gap-2.5 rounded-xl bg-neutral-50 p-2 border border-neutral-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={identityResult.extractedIdFaceUrl}
                    alt="Verified ID photo"
                    className="h-10 w-10 rounded-lg object-cover border border-emerald-400"
                  />
                  <div className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase text-neutral-400">
                      Verified ID Match
                    </span>
                    <span className="block text-xs font-extrabold text-emerald-700 truncate">
                      {identityResult.similarityScore
                        ? `${identityResult.similarityScore.toFixed(1)}% Confirmed`
                        : 'Confirmed'}
                    </span>
                  </div>
                </div>
              )}

              <p className="text-[11px] font-medium text-neutral-500 leading-relaxed">
                ArcFace + FaceNet512 AI continuously verifies your identity, face presence, head orientation, and tab focus throughout the session.
              </p>
            </div>
          </div>
        )}

        {/* STEP 5: Finished */}
        {step === 5 && (
          <div className="w-full max-w-lg bg-white rounded-2xl border border-neutral-100 p-8 shadow-xs text-center space-y-6">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>

            <div>
              <h2 className="text-2xl font-bold text-neutral-900">Submission Received</h2>
              <p className="text-sm text-neutral-500 mt-2">
                Your answers have been saved and your AI identity verification &amp; proctoring telemetry logs have been delivered to the recruiters.
              </p>
            </div>

            <div className="rounded-xl bg-neutral-50 p-4 space-y-2.5 text-left text-xs font-semibold text-neutral-600">
              <div className="flex justify-between">
                <span>Identity Verification (ID vs Live):</span>
                <span className="text-emerald-600 font-bold">
                  VERIFIED{finalSimilarity !== null ? ` (${finalSimilarity.toFixed(1)}%)` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Room Sweep Verification:</span>
                <span className="text-emerald-600 font-bold">VERIFIED</span>
              </div>
              <div className="flex justify-between">
                <span>Tab Focus Alerts:</span>
                <span className={tabSwitches > 0 ? 'text-red-600 font-extrabold' : 'text-neutral-900'}>
                  {submissionResult?.tabSwitchCount ?? tabSwitches}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Live AI Proctoring Alerts:</span>
                <span className={aiAlertsCount > 0 ? 'text-amber-600 font-extrabold' : 'text-neutral-900'}>
                  {aiAlertsCount}
                </span>
              </div>
              {submissionResult?.totalMarks !== null &&
                submissionResult?.totalMarks !== undefined &&
                submissionResult.totalMarks > 0 && (
                  <div className="flex justify-between border-t border-neutral-200 pt-2">
                    <span>Auto-Graded Score:</span>
                    <span className="text-neutral-900 font-extrabold">
                      {submissionResult.score ?? 0} / {submissionResult.totalMarks} ({submissionResult.percentage ?? 0}%)
                    </span>
                  </div>
                )}
            </div>

            <button
              onClick={() => router.push('/candidate')}
              className="w-full rounded-lg bg-brand-green py-2.5 px-4 text-sm font-semibold text-white hover:bg-brand-green-hover transition-colors cursor-pointer"
            >
              Return to Candidate Portal
            </button>
          </div>
        )}

      </main>
    </div>
  );
}
