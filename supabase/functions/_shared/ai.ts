export type Json = Record<string, unknown>

const DEFAULT_MODELS: Record<string, string> = {
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openai/gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
  anthropic: 'claude-3-5-sonnet-latest',
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

async function readJson(res: Response): Promise<Json | null> {
  try {
    return await res.json() as Json
  } catch {
    return null
  }
}

export function parseJson(text: string): Json {
  let value = str(text)
  value = value.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try {
    return JSON.parse(value) as Json
  } catch {
    /* try to extract the first JSON object */
  }
  const start = value.indexOf('{')
  const end = value.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(value.slice(start, end + 1)) as Json
    } catch {
      /* fall through */
    }
  }
  throw new Error('AI returned an invalid response. Please try again.')
}

async function callOpenAICompatible(baseUrl: string, system: string, user: string, jsonMode: boolean, extraHeaders: Record<string, string> = {}): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS.openai
  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      temperature: 0.6,
      max_tokens: 4096,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
    }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const message = str((data?.error as Json)?.message) || str(data?.message) || `AI provider error (${res.status})`
    throw new Error(message)
  }
  const choices = data?.choices as Array<Json> | undefined
  return str(choices?.[0]?.message ? (choices[0].message as Json).content : '')
}

async function callGemini(system: string, user: string, jsonMode: boolean): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS.gemini
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 4096,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const message = str((data?.error as Json)?.message) || `AI provider error (${res.status})`
    throw new Error(message)
  }
  const candidates = data?.candidates as Array<Json> | undefined
  const parts = (candidates?.[0]?.content as Json)?.parts as Array<Json> | undefined
  return (parts || []).map(part => str(part.text)).join('')
}

async function callAnthropic(system: string, user: string): Promise<string> {
  const apiKey = Deno.env.get('AI_API_KEY') || ''
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS.anthropic
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      temperature: 0.6,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  })
  const data = await readJson(res)
  if (!res.ok) {
    const message = str((data?.error as Json)?.message) || `AI provider error (${res.status})`
    throw new Error(message)
  }
  const content = data?.content as Array<Json> | undefined
  return (content || []).map(block => str(block.text)).join('')
}

export async function callAI(system: string, user: string, jsonMode = true): Promise<string> {
  const provider = (Deno.env.get('AI_PROVIDER') || 'openai').toLowerCase()
  if (!Deno.env.get('AI_API_KEY')) {
    throw new Error('AI is not configured. Add AI_API_KEY in Supabase Edge Function secrets.')
  }
  switch (provider) {
    case 'groq':
      return callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', system, user, jsonMode)
    case 'openrouter':
      return callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', system, user, jsonMode, {
        'HTTP-Referer': Deno.env.get('SITE_URL') || 'https://sachin-moun.vercel.app',
        'X-Title': 'Sachin Moun Portfolio Admin',
      })
    case 'gemini':
    case 'google':
      return callGemini(system, user, jsonMode)
    case 'anthropic':
    case 'claude':
      return callAnthropic(system, user)
    case 'openai':
    default:
      return callOpenAICompatible('https://api.openai.com/v1/chat/completions', system, user, jsonMode)
  }
}
