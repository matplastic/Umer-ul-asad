import { GoogleGenAI } from '@google/genai';

// Netlify Function — reads ONE page (a photo or a rendered scan page) of the MAT
// "Employee Personal Information Form" and returns the handwritten / typed values.
// The browser sends one page per call and merges the pages itself, so each call
// stays well inside Netlify's function time limit.
//
// It NEVER touches Firestore. It only returns values; the Employee 360 screen shows
// them to the HR person, who checks and un-ticks anything wrong before saving.
// Credentials are injected by Netlify AI Gateway (same as ai-command-qc).

const IDS = [
  'given', 'surname', 'dob', 'birthPlace', 'nationality', 'marital', 'father', 'mother',
  'education', 'blood', 'passportNo', 'passportExpiry', 'eid', 'eidExpiry', 'homeId',
  'joining', 'job', 'department', 'uaeMobile', 'homeMobile', 'email', 'employeeName',
  'uaeAddress', 'homeAddress', 'emergency', 'emergencyPhone', 'iban', 'tshirt', 'shoe',
];

const PROMPT = `You are reading ONE page (photographed or scanned, possibly dark, blurry, rotated or bilingual English/Hindi/Malayalam) from a UAE factory's employee paperwork. Only the "Employee Personal Information Form" matters. Other pages (for example an "Employee Joining Form" with salary boxes) must be ignored: return null for every key.

Printed labels are in English with translations. Read ONLY the handwritten or typed answers written in the boxes.

Return one JSON object: {"values": {...}, "uncertain": [...]}

"values" keys and the box each one comes from:
given = Given name(s) as on passport; surname = Surname as on passport; dob = Date of birth; birthPlace = Place of birth; nationality = Nationality; marital = Marital status; father = Father's name; mother = Mother's name; education = Highest level of education; blood = Blood group; passportNo = Passport number; passportExpiry = Passport expiry date; eid = Emirates ID number; eidExpiry = Emirates ID expiry date; homeId = Home country ID number; joining = Joining date; job = Job title / trade; department = Department / worksite; uaeMobile = UAE mobile number; homeMobile = Home country mobile number; email = Email address; employeeName = Employee name; uaeAddress = Current UAE address; homeAddress = Permanent home country address; emergency = Emergency contact name and relationship; emergencyPhone = Emergency phone with country code; iban = UAE bank account IBAN; tshirt = T-shirt size; shoe = Safety shoe size.

Rules:
- Use null for any box that is empty, unreadable, or not on this page. NEVER guess or invent.
- Dates must be DD/MM/YYYY (e.g. "17-5-1986" -> "17/05/1986", "10-oct-2025" -> "10/10/2025").
- If an answer is crossed out and rewritten, return the corrected (final) answer only.
- Passport number, Emirates ID and phone numbers: copy every character exactly as written. Emirates ID looks like 784-YYYY-NNNNNNN-N.
- If a box contains an answer such as "No", "N/A" or "-" instead of a real value (for example IBAN), return null.
- Write names in normal capitalisation as written.
- "uncertain" = list of keys you filled in but are not confident about because the handwriting or photo was unclear. Always include digits-heavy fields (passportNo, eid, phones) when any digit is doubtful.

Respond with the JSON object only.`;

function json(statusCode, body) {
  return Response.json(body, { status: statusCode });
}

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

  let body;
  try { body = JSON.parse((await req.text()) || '{}'); } catch { return json(400, { error: 'Invalid JSON body' }); }

  const mediaType = String(body.mediaType || '');
  const data = String(body.data || '');
  if (!/^image\/(jpeg|png|webp)$/.test(mediaType)) return json(400, { error: 'Only JPG, PNG or WEBP pages are accepted' });
  if (!data) return json(400, { error: 'No image data' });
  if (data.length > 5_500_000) return json(413, { error: 'This page image is too large' });

  try {
    const ai = new GoogleGenAI({});
    const modelChain = ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-flash-lite-latest'];
    let result;
    for (const [index, model] of modelChain.entries()) {
      try {
        result = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mediaType, data } }, { text: PROMPT }] }],
          config: { responseMimeType: 'application/json', temperature: 0 },
        });
        break;
      } catch (error) {
        const status = Number(error.status);
        if ([404, 429, 503].includes(status) && index < modelChain.length - 1) continue;
        return json(502, { error: status === 429 || status === 503 ? 'The AI service is busy — try again in a few seconds.' : 'Could not reach the AI service.' });
      }
    }

    let parsed;
    try { parsed = JSON.parse(result?.text || ''); } catch { return json(502, { error: 'The AI answer could not be understood — try a clearer photo.' }); }

    const values = {};
    for (const id of IDS) {
      const v = parsed?.values?.[id];
      if (v !== null && v !== undefined && String(v).trim() !== '') values[id] = String(v).replace(/\s+/g, ' ').trim();
    }
    const uncertain = Array.isArray(parsed?.uncertain) ? parsed.uncertain.filter((k) => IDS.includes(k) && values[k] !== undefined) : [];
    return json(200, { values, uncertain });
  } catch {
    console.error('[ai-read-employee-form] request failed');
    return json(502, { error: 'Something went wrong reading this page — please try again.' });
  }
};
