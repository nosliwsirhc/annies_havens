// A job application from the Careers page form (components/JobApplicationForm.astro
// → api/apply.ts), in the shapes the recruitment email and FileDrop take. Pure:
// no Worker bindings.
//
// Ported from the Safe Harbours site (its lib/job-application.ts), so both
// agencies ask the same questions, word for word, and FileDrop gets the same
// answers from each (owner, 2026-12-08: "Same as Safe Harbours"). No answer
// turns anyone away. FileDrop's rules are in its plan for job applicants,
// section 11: type enquiry.job_application, the `application` keys below, and
// the résumé described in `resume` (PDF or .docx, 1 byte to 10 MB, its
// SHA-256), which the website then uploads to the address FileDrop answers
// with (lib/filedrop.ts).
import { FIELD_MAX_LENGTH, withoutNulls } from './form';

/** Where Annie's Havens works from, as the commute question names it. */
export const JOB_LOCATION = 'Hamilton, ON';

/** The questions, as the Safe Harbours form asks them. */
export const JOB_QUESTIONS = {
  cywDiploma: 'Do you have a diploma or certificate in Child and Youth Work, or an equivalent credential?',
  atRiskExperience: 'Do you have direct experience working with at-risk youth or children in care?',
  experienceYears: 'How many years of relevant experience do you have?',
  settings: 'Where did that experience take place?',
  settingsOther: 'Other experience (please specify)',
  preference: 'Full-time or part-time preference',
  canCommuteOrRelocate: `I can commute or relocate to ${JOB_LOCATION}.`,
  consentToChecks:
    'I understand this role requires a child welfare background check and a vulnerable sector police check, and I consent to these checks as part of the hiring process.',
} as const;

/** Where the experience took place. The values are FileDrop's. */
export const EXPERIENCE_SETTINGS = [
  ['foster_care', 'Foster care'],
  ['group_home', 'Group home'],
  ['residential_treatment', 'Residential treatment'],
  ['school', 'School setting'],
  ['other', 'Other'],
] as const;
export type ExperienceSetting = (typeof EXPERIENCE_SETTINGS)[number][0];

export const PREFERENCES = [
  ['full_time', 'Full Time'],
  ['part_time', 'Part Time'],
] as const;
export type Preference = (typeof PREFERENCES)[number][0];

/** FileDrop takes 0 to 60 years, with at most one decimal place. */
export const MAX_EXPERIENCE_YEARS = 60;

export interface Application {
  /** true = Yes, false = No, null = not answered. */
  cywDiploma: boolean | null;
  atRiskExperience: boolean | null;
  experienceYears: number | null;
  /** Empty when not answered. */
  settings: ExperienceSetting[];
  /** What "other" was; '' when not given. Typing it counts as ticking "Other". */
  settingsOther: string;
  preference: Preference | null;
  /** A ticked box is true. An unticked box says nothing, so it is not answered (null), never "no". */
  canCommuteOrRelocate: boolean | null;
  consentToChecks: boolean | null;
}

export interface Applicant {
  first: string;
  last: string;
  email: string;
  phone: string;
  message: string;
  application: Application;
}

const yesNo = (value: string): boolean | null => (value === 'yes' ? true : value === 'no' ? false : null);
const answerText = (a: boolean | null): string => (a === true ? 'Yes' : a === false ? 'No' : 'Not answered');
const fileDropText = (value: string): string => withoutNulls(value).trim();

/** Years as typed, or null when blank or not a number from 0 to 60 (rounded to one decimal place). */
export function experienceYears(value: string): number | null {
  const s = value.trim();
  // "4", "4.5" and ".5", as a number box sends them.
  if (!/^(\d{1,3}(\.\d+)?|\.\d+)$/.test(s)) return null;
  const years = Math.round(Number(s) * 10) / 10;
  return years <= MAX_EXPERIENCE_YEARS ? years : null;
}

/**
 * The answers from a submitted form. `get` gives one field's trimmed text (''
 * when it is missing), `getAll` every value of a field that can repeat (the
 * checkboxes). Anything unexpected reads as not answered. The caller has
 * already refused a settingsOther over FIELD_MAX_LENGTH.
 */
export function readApplication(get: (name: string) => string, getAll: (name: string) => string[]): Application {
  const chosen = new Set(getAll('settings'));
  // The box for "other" is always on screen: what someone types in it counts,
  // whether or not they also ticked "Other".
  const settingsOther = get('settingsOther').slice(0, FIELD_MAX_LENGTH);
  if (settingsOther) chosen.add('other');
  const settings = EXPERIENCE_SETTINGS.map(([value]) => value).filter((value) => chosen.has(value));
  const preference = get('preference');
  const ticked = (name: string) => (get(name) === 'yes' ? true : null);
  return {
    cywDiploma: yesNo(get('cywDiploma')),
    atRiskExperience: yesNo(get('atRiskExperience')),
    experienceYears: experienceYears(get('experienceYears')),
    settings,
    settingsOther,
    preference: PREFERENCES.some(([value]) => value === preference) ? (preference as Preference) : null,
    canCommuteOrRelocate: ticked('canCommuteOrRelocate'),
    consentToChecks: ticked('consentToChecks'),
  };
}

// ---------------------------------------------------------------------------
// The résumé
// ---------------------------------------------------------------------------

/** FileDrop's limit: 10 MB (10,485,760 bytes). */
export const MAX_RESUME_BYTES = 10 * 1024 * 1024;

export const RESUME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const;

/** The file box's `accept`: what the file picker offers. */
export const RESUME_ACCEPT = `.pdf,.docx,${RESUME_TYPES.pdf},${RESUME_TYPES.docx}`;

/** Shown when the file is refused (FileDrop's wording). */
export const RESUME_REFUSED = 'Please attach a PDF or Word (.docx) file, up to 10 MB.';

/** What FileDrop is told about the résumé before the website uploads it. */
export interface ResumeDeclaration {
  fileName: string;
  contentType: string;
  contentLength: number;
  sha256: string;
}

const startsWith = (bytes: Uint8Array, signature: number[]) => signature.every((b, i) => bytes[i] === b);
// "%PDF-", and a zip's "PK\x03\x04" or "PK\x05\x06" (a .docx is a zip), as FileDrop checks them.
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const EMPTY_ZIP = [0x50, 0x4b, 0x05, 0x06];

// Characters that don't belong in a file name: control characters (a line break),
// invisible formatting ones (a right-to-left mark can disguise ".exe" as ".pdf"),
// the line and paragraph separators, and folder separators.
const UNSAFE_NAME = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\]/u;

/**
 * Check the file as FileDrop will: its name ends in .pdf or .docx and its first
 * bytes agree, and it is 1 byte to 10 MB. Null when it is refused. The name sent
 * on is the visitor's, unless it is empty, over 255 characters or holds a
 * character that doesn't belong in one: then "resume.pdf" or "resume.docx".
 */
export function checkResume(name: string, bytes: Uint8Array): { fileName: string; contentType: string } | null {
  if (bytes.length < 1 || bytes.length > MAX_RESUME_BYTES) return null;
  const trimmed = name.trim();
  const ending = /\.([a-z]+)$/i.exec(trimmed)?.[1]?.toLowerCase();
  const kind =
    ending === 'pdf' && startsWith(bytes, PDF) ? 'pdf' : ending === 'docx' && (startsWith(bytes, ZIP) || startsWith(bytes, EMPTY_ZIP)) ? 'docx' : null;
  if (!kind) return null;
  const fileName = trimmed.length > 0 && trimmed.length <= 255 && !UNSAFE_NAME.test(trimmed) ? trimmed : `resume.${kind}`;
  return { fileName, contentType: RESUME_TYPES[kind] };
}

/** The SHA-256 of the exact bytes, as 64 lower-case hex characters. */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The bytes as base64, for an email attachment. The runtime's own
 * Uint8Array.prototype.toBase64 where it has one (a few milliseconds for
 * 10 MB). Otherwise each 24 KB chunk (a multiple of 3 bytes, so the pieces
 * join cleanly) is encoded on its own with String.fromCharCode.apply: quick,
 * and never a whole-file text copy in memory beside the result.
 */
export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === 'function') return native.call(bytes);
  const parts: string[] = [];
  const CHUNK = 0x6000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[])));
  }
  return parts.join('');
}

// ---------------------------------------------------------------------------
// What the recruitment email and FileDrop get
// ---------------------------------------------------------------------------

const settingLabel = (value: ExperienceSetting) => EXPERIENCE_SETTINGS.find(([v]) => v === value)?.[1] ?? value;

/** The answers for the recruitment email: each full question and its answer. */
export function applicationRows(a: Application): { question: string; value: string }[] {
  const ticked = (v: boolean | null) => (v === true ? 'Yes' : 'Not ticked');
  return [
    { question: JOB_QUESTIONS.cywDiploma, value: answerText(a.cywDiploma) },
    { question: JOB_QUESTIONS.atRiskExperience, value: answerText(a.atRiskExperience) },
    { question: JOB_QUESTIONS.experienceYears, value: a.experienceYears === null ? 'Not answered' : String(a.experienceYears) },
    { question: JOB_QUESTIONS.settings, value: a.settings.length ? a.settings.map(settingLabel).join(', ') : 'Not answered' },
    ...(a.settingsOther ? [{ question: JOB_QUESTIONS.settingsOther, value: a.settingsOther }] : []),
    { question: JOB_QUESTIONS.preference, value: PREFERENCES.find(([v]) => v === a.preference)?.[1] ?? 'Not answered' },
    { question: JOB_QUESTIONS.canCommuteOrRelocate, value: ticked(a.canCommuteOrRelocate) },
    { question: JOB_QUESTIONS.consentToChecks, value: ticked(a.consentToChecks) },
  ];
}

/**
 * The JSON FileDrop takes (enquiry.job_application). Blank fields and
 * unanswered questions are left out; `resume` only when one is being sent.
 */
export function applicationBody(a: Applicant, resume: ResumeDeclaration | null): string {
  const data: Record<string, unknown> = {};
  for (const key of ['first', 'last', 'email', 'phone', 'message'] as const) {
    const value = fileDropText(a[key]);
    if (value) data[key] = value;
  }
  const answers = a.application;
  const application: Record<string, unknown> = {};
  for (const key of ['cywDiploma', 'atRiskExperience', 'experienceYears', 'preference', 'canCommuteOrRelocate', 'consentToChecks'] as const) {
    if (answers[key] !== null) application[key] = answers[key];
  }
  if (answers.settings.length > 0) application.settings = answers.settings;
  const other = fileDropText(answers.settingsOther);
  if (answers.settings.includes('other') && other) application.settingsOther = other;
  if (Object.keys(application).length > 0) data.application = application;
  if (resume) data.resume = { fileName: resume.fileName, contentType: resume.contentType, contentLength: resume.contentLength, sha256: resume.sha256 };
  return JSON.stringify({ type: 'enquiry.job_application', data });
}
