'use client';

import React, { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import { apiRequest } from '../../../../utils/api';
import { useToast } from '../../../../context/ToastContext';

interface LogEvent {
  id: string;
  source?: string;
  eventType: string;
  description: string;
  severity: 'CRITICAL' | 'HIGH' | 'LOW';
  rawSeverity?: string;
  confidence?: number | null;
  evidenceType?: string | null;
  evidenceUrl?: string | null;
  timestamp: string;
}

interface IdentityVerificationAudit {
  status: string;
  similarityScore?: number | null;
  faceMatchConfidence?: number | null;
  livenessPassed?: boolean | null;
  verificationAttempts?: number;
  verifiedAt?: string | null;
  idCardImageUrl?: string | null;
  extractedIdFaceUrl?: string | null;
  liveFaceImageUrl?: string | null;
  verificationDetails?: {
    lastVerification?: {
      antispoofScore?: number | null;
      code?: string;
      reason?: string;
      models?: {
        arcface?: { distance: number; threshold: number; similarity: number; verified: boolean };
        facenet512?: { distance: number; threshold: number; similarity: number; verified: boolean };
      };
    };
  } | null;
}

interface CandidateLogsSummary {
  id: string; // Attempt ID
  name: string;
  email: string;
  assessmentTitle: string;
  attemptStatus?: string;
  startedAt?: string | null;
  submittedAt?: string | null;
  score?: number | null;
  totalMarks?: number | null;
  percentage?: number | null;
  passed?: boolean | null;
  maxTabSwitches?: number;
  overallRisk: 'CRITICAL' | 'HIGH' | 'LOW';
  tabSwitches: number;
  faceMatchStatus: 'CONFIRMED' | 'FAILED' | 'WARNING';
  roomScanStatus: 'CLEAN' | 'WARNING';
  identityVerification?: IdentityVerificationAudit | null;
  riskScore?: {
    rawScore: number;
    normalizedScore: number;
    riskLevel: string;
    totalEvents: number;
    lowEvents: number;
    mediumEvents: number;
    highEvents: number;
    criticalEvents: number;
  } | null;
  events: LogEvent[];
}

export default function CandidateLogsPage() {
  const router = useRouter();
  const params = useParams();
  const { candidateId } = params; // Represents the attempt ID
  const { error: toastError } = useToast();

  const [candidateData, setCandidateData] = useState<CandidateLogsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  // Lightbox modal for viewing evidence screenshots / ID photos full size
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  // Search and Pagination State for events
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 6;

  useEffect(() => {
    if (!candidateId) return;

    async function loadCandidateLog() {
      try {
        const data = await apiRequest<CandidateLogsSummary[]>('assessments/logs/all');
        if (data) {
          const matched = data.find((c) => c.id === candidateId);
          if (matched) {
            setCandidateData(matched);
          } else {
            toastError('Specific candidate proctoring report not found.');
            router.push('/dashboard/logs');
          }
        }
      } catch (err) {
        toastError('Failed to load candidate proctoring logs.');
        console.error(err);
      } finally {
        setLoading(false);
      }
    }

    loadCandidateLog();
  }, [candidateId, toastError, router]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <svg className="animate-spin h-8 w-8 text-brand-green" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
      </div>
    );
  }

  if (!candidateData) return null;

  const idAudit = candidateData.identityVerification;
  const lastVerif = idAudit?.verificationDetails?.lastVerification;

  return (
    <div className="space-y-6">
      {/* Back navigation */}
      <div>
        <Link
          href="/dashboard/logs"
          className="inline-flex items-center gap-1 text-xs font-bold text-neutral-500 hover:text-neutral-900 transition-colors"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 19l-7-7 7-7" />
          </svg>
          Back to Proctoring Reports
        </Link>
      </div>

      {/* Main Candidate Card Summary */}
      <div className="rounded-2xl border border-neutral-100 bg-white p-6 shadow-xs space-y-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-neutral-50">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-green-light text-brand-green font-bold text-base overflow-hidden">
              {idAudit?.liveFaceImageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={idAudit.liveFaceImageUrl}
                  alt={candidateData.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                candidateData.name ? candidateData.name.split(' ').map((n) => n[0]).join('') : '?'
              )}
            </div>
            <div>
              <h1 className="text-xl font-bold text-neutral-900">{candidateData.name}</h1>
              <p className="text-xs text-neutral-500 font-medium">{candidateData.email}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {candidateData.attemptStatus && (
              <span className={`inline-flex items-center rounded-full px-3 py-1 text-2xs font-extrabold border ${
                candidateData.attemptStatus === 'SUBMITTED' || candidateData.attemptStatus === 'AUTO_SUBMITTED'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                  : 'bg-blue-50 text-blue-700 border-blue-100'
              }`}>
                {candidateData.attemptStatus.replace('_', ' ')}
              </span>
            )}
            <span className="text-2xs text-neutral-400 font-bold uppercase">Risk Level:</span>
            <span className={`inline-flex items-center rounded-full px-3 py-1 text-2xs font-extrabold border ${
              candidateData.overallRisk === 'CRITICAL'
                ? 'bg-red-50 text-red-700 border-red-100 animate-pulse'
                : candidateData.overallRisk === 'HIGH'
                  ? 'bg-amber-50 text-amber-700 border-amber-100'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-100'
            }`}>
              {candidateData.overallRisk}
              {candidateData.riskScore ? ` (${Math.round(candidateData.riskScore.normalizedScore * 100)}%)` : ''}
            </span>
          </div>
        </div>

        {/* Info Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-neutral-50/50 rounded-xl p-4 border border-neutral-100/50">
            <span className="block text-3xs font-bold text-neutral-400 uppercase">Assessment Title</span>
            <span className="text-sm font-bold text-neutral-800 leading-snug block mt-1">{candidateData.assessmentTitle}</span>
          </div>
          <div className="bg-neutral-50/50 rounded-xl p-4 border border-neutral-100/50">
            <span className="block text-3xs font-bold text-neutral-400 uppercase">Exam Attempt ID</span>
            <span className="text-sm font-mono text-neutral-600 block mt-1 break-all">{candidateData.id}</span>
          </div>
          <div className="bg-neutral-50/50 rounded-xl p-4 border border-neutral-100/50 flex flex-col justify-center">
            <span className="block text-3xs font-bold text-neutral-400 uppercase mb-1">Exam Score &amp; Outcome</span>
            {candidateData.totalMarks && candidateData.totalMarks > 0 ? (
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold text-neutral-900">
                  {candidateData.score ?? 0}/{candidateData.totalMarks} ({candidateData.percentage ?? 0}%)
                </span>
                {candidateData.passed !== null && candidateData.passed !== undefined && (
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    candidateData.passed
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-red-100 text-red-700'
                  }`}>
                    {candidateData.passed ? 'PASSED' : 'FAILED'}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500"></span>
                <span className="text-xs font-bold text-neutral-700">
                  {candidateData.submittedAt
                    ? `Submitted ${new Date(candidateData.submittedAt).toLocaleString()}`
                    : 'Active Attempt Logs'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Compliance metrics widgets */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          {/* Tab switches */}
          <div className="border border-neutral-100 bg-white rounded-xl p-4 text-center">
            <span className="block text-3xs font-bold text-neutral-400 uppercase">Tab Switches</span>
            <span className={`text-xl font-black block mt-1 ${candidateData.tabSwitches > 0 ? 'text-red-600' : 'text-neutral-700'}`}>
              {candidateData.tabSwitches}
            </span>
            <span className="text-4xs text-neutral-400 uppercase font-semibold mt-1 block">
              Limit exceeded if &gt; {candidateData.maxTabSwitches ?? 5}
            </span>
          </div>

          {/* Identity verification */}
          <div className="border border-neutral-100 bg-white rounded-xl p-4 text-center">
            <span className="block text-3xs font-bold text-neutral-400 uppercase">AI Identity Verification</span>
            <span className={`text-xl font-black block mt-1 ${
              candidateData.faceMatchStatus === 'CONFIRMED'
                ? 'text-brand-green'
                : candidateData.faceMatchStatus === 'FAILED'
                  ? 'text-red-600'
                  : 'text-amber-600'
            }`}>
              {candidateData.faceMatchStatus}
            </span>
            <span className="text-4xs text-neutral-500 font-semibold mt-1 block">
              {typeof idAudit?.similarityScore === 'number'
                ? `ID vs Live Similarity: ${idAudit.similarityScore.toFixed(1)}%`
                : 'ID card vs live camera check'}
            </span>
          </div>

          {/* Room scan status */}
          <div className="border border-neutral-100 bg-white rounded-xl p-4 text-center">
            <span className="block text-3xs font-bold text-neutral-400 uppercase">Room Cleanliness</span>
            <span className={`text-xl font-black block mt-1 ${candidateData.roomScanStatus === 'CLEAN' ? 'text-brand-green' : 'text-amber-600'}`}>
              {candidateData.roomScanStatus}
            </span>
            <span className="text-4xs text-neutral-400 uppercase font-semibold mt-1 block">Workspace environmental scan</span>
          </div>
        </div>
      </div>

      {/* AI Identity Verification Audit Card (ID Card vs Live Camera Evidence) */}
      {idAudit && (
        <div className="rounded-2xl border border-neutral-100 bg-white p-6 shadow-xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-50 pb-3">
            <div>
              <h2 className="text-base font-bold text-neutral-800">
                Biometric Identity Verification Audit
              </h2>
              <p className="text-xs text-neutral-400 mt-0.5">
                Pretrained RetinaFace + ArcFace + FaceNet512 ensemble &amp; MiniFASNet anti-spoofing audit.
              </p>
            </div>
            <span className={`rounded-full px-3 py-1 text-2xs font-extrabold border ${
              idAudit.status === 'VERIFIED'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : idAudit.status === 'FAILED'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}>
              {idAudit.status}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-center">
            {/* Side-by-side photos */}
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {/* Extracted ID Card Photo */}
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/50 p-3 text-center space-y-2">
                <span className="block text-3xs font-bold uppercase text-neutral-400">
                  Extracted ID Photo
                </span>
                {idAudit.extractedIdFaceUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={idAudit.extractedIdFaceUrl}
                    alt="Extracted ID card face"
                    onClick={() =>
                      setPreviewImage({
                        url: idAudit.extractedIdFaceUrl!,
                        title: 'Extracted ID Card Face Photo',
                      })
                    }
                    className="h-32 w-32 mx-auto rounded-xl object-cover border-2 border-brand-green-border cursor-pointer hover:opacity-90 transition-opacity"
                  />
                ) : (
                  <div className="h-32 w-32 mx-auto rounded-xl bg-neutral-100 flex items-center justify-center text-2xs text-neutral-400">
                    Not Captured
                  </div>
                )}
              </div>

              {/* Live Camera Verified Photo */}
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/50 p-3 text-center space-y-2">
                <span className="block text-3xs font-bold uppercase text-neutral-400">
                  Live Camera Face
                </span>
                {idAudit.liveFaceImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={idAudit.liveFaceImageUrl}
                    alt="Live camera face"
                    onClick={() =>
                      setPreviewImage({
                        url: idAudit.liveFaceImageUrl!,
                        title: 'Live Verified Camera Face',
                      })
                    }
                    className="h-32 w-32 mx-auto rounded-xl object-cover border-2 border-brand-green-border cursor-pointer hover:opacity-90 transition-opacity"
                  />
                ) : (
                  <div className="h-32 w-32 mx-auto rounded-xl bg-neutral-100 flex items-center justify-center text-2xs text-neutral-400">
                    Not Captured
                  </div>
                )}
              </div>

              {/* Full ID Card Capture */}
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/50 p-3 text-center space-y-2">
                <span className="block text-3xs font-bold uppercase text-neutral-400">
                  ID Card Frame
                </span>
                {idAudit.idCardImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={idAudit.idCardImageUrl}
                    alt="Captured ID card frame"
                    onClick={() =>
                      setPreviewImage({
                        url: idAudit.idCardImageUrl!,
                        title: 'Captured ID Card Frame',
                      })
                    }
                    className="h-32 w-full rounded-xl object-contain bg-neutral-900 cursor-pointer hover:opacity-90 transition-opacity"
                  />
                ) : (
                  <div className="h-32 w-full rounded-xl bg-neutral-100 flex items-center justify-center text-2xs text-neutral-400">
                    Not Stored
                  </div>
                )}
              </div>
            </div>

            {/* Model Telemetry Metrics */}
            <div className="rounded-xl border border-neutral-100 bg-neutral-50/40 p-4 space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-neutral-500 font-medium">Ensemble Similarity:</span>
                <span className="font-extrabold text-neutral-900">
                  {typeof idAudit.similarityScore === 'number'
                    ? `${idAudit.similarityScore.toFixed(1)}%`
                    : 'N/A'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500 font-medium">Match Confidence:</span>
                <span className="font-extrabold text-neutral-900">
                  {typeof idAudit.faceMatchConfidence === 'number'
                    ? `${idAudit.faceMatchConfidence.toFixed(1)}%`
                    : 'N/A'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500 font-medium">Liveness / Anti-Spoof:</span>
                <span className={`font-extrabold ${idAudit.livenessPassed ? 'text-emerald-600' : 'text-red-600'}`}>
                  {idAudit.livenessPassed === null || idAudit.livenessPassed === undefined
                    ? 'N/A'
                    : idAudit.livenessPassed
                      ? 'PASSED'
                      : 'FAILED'}
                </span>
              </div>
              {lastVerif?.models?.arcface && (
                <div className="flex justify-between">
                  <span className="text-neutral-500 font-medium">ArcFace (ResNet-100):</span>
                  <span className="font-bold text-neutral-800">
                    {lastVerif.models.arcface.similarity.toFixed(1)}% (d={lastVerif.models.arcface.distance})
                  </span>
                </div>
              )}
              {lastVerif?.models?.facenet512 && (
                <div className="flex justify-between">
                  <span className="text-neutral-500 font-medium">FaceNet512:</span>
                  <span className="font-bold text-neutral-800">
                    {lastVerif.models.facenet512.similarity.toFixed(1)}% (d={lastVerif.models.facenet512.distance})
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-neutral-500 font-medium">Verification Attempts:</span>
                <span className="font-bold text-neutral-800">{idAudit.verificationAttempts ?? 0}</span>
              </div>
              {idAudit.verifiedAt && (
                <div className="flex justify-between border-t border-neutral-200/70 pt-2">
                  <span className="text-neutral-500 font-medium">Verified At:</span>
                  <span className="font-semibold text-neutral-700">
                    {new Date(idAudit.verifiedAt).toLocaleTimeString()}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* YAMNet Smart Audio Monitoring Audit Summary */}
      {(() => {
        const AUDIO_TYPES = new Set([
          'VOICE_DETECTED',
          'WHISPERING_DETECTED',
          'DOOR_SOUND_DETECTED',
          'MOBILE_RINGTONE_DETECTED',
          'MEDIA_AUDIO_DETECTED',
          'SUSPICIOUS_AUDIO_DETECTED',
        ]);
        const audioEvents = candidateData.events.filter((ev) => AUDIO_TYPES.has(ev.eventType));
        return (
          <div className="rounded-2xl border border-neutral-100 bg-white p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-neutral-800">YAMNet Smart Audio Monitoring Audit</h2>
                <p className="text-xs text-neutral-400">
                  Real-time detection of human speech, door sounds, mobile ringtones, and media playback (birds, animals &amp; street noise filtered).
                </p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                  audioEvents.length > 0
                    ? 'bg-red-50 text-red-700 border border-red-200'
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                }`}
              >
                {audioEvents.length > 0
                  ? `${audioEvents.length} Suspicious Audio Event${audioEvents.length > 1 ? 's' : ''}`
                  : 'NO SUSPICIOUS AUDIO'}
              </span>
            </div>

            {audioEvents.length === 0 ? (
              <p className="text-xs text-neutral-500">
                No suspicious human voices, door sounds, mobile ringtones, or media playback were flagged during this session.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {audioEvents.slice(0, 6).map((ae) => (
                  <div
                    key={ae.id}
                    className="rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold text-neutral-900 truncate">
                        {ae.eventType.replace(/_/g, ' ')}
                      </span>
                      {typeof ae.confidence === 'number' && (
                        <span className="rounded-md bg-red-100 text-red-700 px-1.5 py-0.5 text-[10px] font-extrabold shrink-0">
                          {Math.round(ae.confidence * 100)}% conf
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-neutral-600 leading-snug">{ae.description}</p>
                    <span className="block text-[10px] text-neutral-400 font-medium">
                      {ae.timestamp ? new Date(ae.timestamp).toLocaleTimeString() : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* MediaPipe Eyeball Gaze & Head/Neck Tracking Audit */}
      {(() => {
        const GAZE_NECK_TYPES = new Set([
          'EYE_GAZE_DEVIATION',
          'HEAD_NECK_MOVEMENT',
          'HEAD_POSE_DEVIATION',
        ]);
        const gazeEvents = candidateData.events.filter((ev) => GAZE_NECK_TYPES.has(ev.eventType));
        const eyeEvents = gazeEvents.filter((ev) => ev.eventType === 'EYE_GAZE_DEVIATION');
        const neckEvents = gazeEvents.filter((ev) => ev.eventType !== 'EYE_GAZE_DEVIATION');
        return (
          <div className="rounded-2xl border border-neutral-100 bg-white p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-neutral-800">MediaPipe Eyeball Gaze &amp; Head/Neck Tracking Audit</h2>
                <p className="text-xs text-neutral-400">
                  Real-time iris gaze direction (Looking Left/Right/Up/Down) and 3D head/neck orientation (yaw, pitch, roll).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                    gazeEvents.length > 0
                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  {gazeEvents.length > 0
                    ? `${eyeEvents.length} Eye Gaze • ${neckEvents.length} Head/Neck Alerts`
                    : 'EYES & NECK CENTERED'}
                </span>
              </div>
            </div>

            {gazeEvents.length === 0 ? (
              <p className="text-xs text-neutral-500">
                Candidate kept eyes focused on the screen and maintained centered head/neck posture throughout the assessment.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {gazeEvents.slice(0, 6).map((ge) => (
                  <div
                    key={ge.id}
                    className="rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold text-neutral-900 truncate">
                        {ge.eventType.replace(/_/g, ' ')}
                      </span>
                      {typeof ge.confidence === 'number' && (
                        <span className="rounded-md bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[10px] font-extrabold shrink-0">
                          {Math.round(ge.confidence * 100)}% conf
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-neutral-600 leading-snug">{ge.description}</p>
                    <span className="block text-[10px] text-neutral-400 font-medium">
                      {ge.timestamp ? new Date(ge.timestamp).toLocaleTimeString() : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Proctoring Event Timeline */}
      <div className="rounded-2xl border border-neutral-100 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-neutral-50 pb-2 gap-4">
          <h2 className="text-base font-bold text-neutral-800">Proctoring &amp; Violation History Timeline</h2>
          {candidateData.events.length > 0 && (
            <div className="relative max-w-xs w-full">
              <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-neutral-400">
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              </span>
              <input
                type="text"
                placeholder="Search events..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                className="block w-full rounded-lg border border-neutral-200 bg-neutral-50 pl-9 pr-3 py-1.5 text-xs text-neutral-900 focus:border-brand-green focus:bg-white focus:outline-none transition-colors"
              />
            </div>
          )}
        </div>

        {candidateData.events.length === 0 ? (
          <div className="text-center py-12">
            <svg className="mx-auto h-12 w-12 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <h3 className="mt-4 text-sm font-bold text-neutral-800">Perfect compliance session</h3>
            <p className="mt-2 text-xs text-neutral-400 max-w-sm mx-auto">No proctoring violations, tab switches, or object anomalies were flagged during this candidate&apos;s test window.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="relative border-l border-neutral-200 pl-6 ml-4 space-y-6 pt-2 pb-2">
              {(() => {
                const filteredEvents = candidateData.events.filter((e) => {
                  const q = searchQuery.toLowerCase();
                  return (
                    e.eventType.toLowerCase().includes(q) ||
                    e.description.toLowerCase().includes(q) ||
                    (e.source || '').toLowerCase().includes(q)
                  );
                });

                const totalPages = Math.ceil(filteredEvents.length / itemsPerPage);
                const paginatedEvents = filteredEvents.slice(
                  (currentPage - 1) * itemsPerPage,
                  currentPage * itemsPerPage
                );

                if (filteredEvents.length === 0) {
                  return <p className="text-xs text-neutral-500 py-4">No events match your search.</p>;
                }

                return (
                  <>
                    {paginatedEvents.map((e) => (
                      <div key={e.id} className="relative">
                        {/* Timeline node marker */}
                        <span className={`absolute -left-[31px] top-1 h-3.5 w-3.5 rounded-full border-4 border-white shadow-xs ${
                          e.eventType === 'IDENTITY_VERIFIED' || e.eventType === 'ROOM_VERIFIED'
                            ? 'bg-emerald-500'
                            : e.severity === 'CRITICAL'
                              ? 'bg-red-500'
                              : e.severity === 'HIGH'
                                ? 'bg-amber-500'
                                : 'bg-blue-500'
                        }`}></span>

                        <div className="bg-neutral-50/40 rounded-xl p-4 border border-neutral-100 hover:border-neutral-200 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`inline-block rounded-md px-1.5 py-0.5 text-4xs font-extrabold text-white ${
                                  e.eventType === 'IDENTITY_VERIFIED' || e.eventType === 'ROOM_VERIFIED'
                                    ? 'bg-emerald-600'
                                    : e.severity === 'CRITICAL'
                                      ? 'bg-red-600'
                                      : e.severity === 'HIGH'
                                        ? 'bg-amber-500'
                                        : 'bg-blue-500'
                                }`}>
                                  {e.eventType === 'IDENTITY_VERIFIED' || e.eventType === 'ROOM_VERIFIED'
                                    ? 'VERIFIED'
                                    : e.severity}
                                </span>
                                {e.source && (
                                  <span className="inline-block rounded-md bg-neutral-200/70 px-1.5 py-0.5 text-4xs font-bold text-neutral-700 uppercase">
                                    {e.source}
                                  </span>
                                )}
                                <h4 className="text-xs font-bold text-neutral-900">{e.eventType}</h4>
                                {typeof e.confidence === 'number' && (
                                  <span className="text-[10px] font-semibold text-neutral-400">
                                    ({Math.round(e.confidence * 100)}% conf)
                                  </span>
                                )}
                              </div>

                              <span className="text-3xs font-semibold text-neutral-400">
                                {e.timestamp ? new Date(e.timestamp).toLocaleString() : ''}
                              </span>
                            </div>
                            <p className="text-xs text-neutral-500 mt-2 leading-relaxed font-medium">{e.description}</p>
                          </div>

                          {/* Evidence Snapshot Thumbnail */}
                          {e.evidenceUrl && (
                            <div className="shrink-0">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={e.evidenceUrl}
                                alt={`Evidence for ${e.eventType}`}
                                onClick={() =>
                                  setPreviewImage({
                                    url: e.evidenceUrl!,
                                    title: `${e.eventType} — ${new Date(e.timestamp).toLocaleString()}`,
                                  })
                                }
                                className="h-16 w-24 rounded-lg object-cover border border-neutral-200 cursor-pointer hover:ring-2 hover:ring-brand-green transition-all"
                              />
                              <span className="block text-[9px] text-center text-neutral-400 font-semibold mt-0.5">
                                Click to zoom
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}

                    {/* Pagination Controls for Events */}
                    {totalPages > 1 && (
                      <div className="flex items-center justify-between pt-4 mt-6">
                        <button
                          onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                          disabled={currentPage === 1}
                          className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-3xs font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          Previous
                        </button>
                        <span className="text-3xs font-medium text-neutral-500">
                          Page {currentPage} of {totalPages}
                        </span>
                        <button
                          onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                          disabled={currentPage === totalPages}
                          className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-3xs font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      {/* Evidence Lightbox Modal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="max-w-2xl w-full bg-white rounded-2xl p-4 space-y-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
              <h3 className="text-sm font-bold text-neutral-800">{previewImage.title}</h3>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-neutral-500 hover:bg-neutral-100 cursor-pointer"
              >
                Close
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImage.url}
              alt={previewImage.title}
              className="w-full max-h-[70vh] object-contain rounded-xl bg-neutral-950"
            />
          </div>
        </div>
      )}
    </div>
  );
}
