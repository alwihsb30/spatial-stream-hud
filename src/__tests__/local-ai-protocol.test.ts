import { describe, expect, it } from 'vitest';
import {
  buildInteractiveSandboxReply,
  buildLocalChatCompletionsUrl,
  buildOpenAIChatMessages,
  buildOpenAIChatRequestBody,
  classifyLocalAIError,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_LOCAL_MODEL,
  isValidHttpEndpointUrl,
  normalizeLocalOpenAIBaseUrl,
  parseOpenAISSEDataLine,
  shouldRetryWithoutStreamOptions,
  ThinkTagStreamParser
} from '../utils/local-ai-protocol';

describe('local OpenAI / Ollama endpoint and payload builders', () => {
  it('normalizes Ollama and OpenAI-compatible endpoints cleanly', () => {
    expect(normalizeLocalOpenAIBaseUrl('')).toBe(DEFAULT_LOCAL_BASE_URL);
    expect(normalizeLocalOpenAIBaseUrl('http://localhost:11434')).toBe(
      'http://localhost:11434/v1'
    );
    expect(normalizeLocalOpenAIBaseUrl('http://localhost:11434/')).toBe(
      'http://localhost:11434/v1'
    );
    expect(normalizeLocalOpenAIBaseUrl('http://localhost:11434/v1/chat/completions')).toBe(
      'http://localhost:11434/v1'
    );
    expect(buildLocalChatCompletionsUrl('http://127.0.0.1:1234/v1/')).toBe(
      'http://127.0.0.1:1234/v1/chat/completions'
    );

    expect(isValidHttpEndpointUrl('http://localhost:11434/v1')).toBe(true);
    expect(isValidHttpEndpointUrl('https://inference.local/v1')).toBe(true);
    expect(isValidHttpEndpointUrl('ftp://localhost:11434')).toBe(false);
    expect(isValidHttpEndpointUrl('not a url')).toBe(false);
  });

  it('converts Gemini history to small-model-friendly OpenAI messages while stripping thoughtSignature and function turns', () => {
    const messages = buildOpenAIChatMessages(
      [
        { role: 'user', parts: [{ text: 'Halo AEGIS' }] },
        {
          role: 'model',
          parts: [
            { text: 'internal hidden thought', thought: true, thoughtSignature: 'SIG_SECRET' },
            { text: 'Halo! Ada yang bisa dibantu?', thoughtSignature: 'SIG_SECRET' }
          ]
        },
        {
          role: 'function',
          parts: [{ functionResponse: { name: 'query_neural_vault', response: { total: 1 } } }]
        },
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/webp', data: 'BASE64DATA' } },
            { text: 'Jelaskan gambar ini' }
          ]
        }
      ],
      'Custom system persona'
    );

    expect(messages[0].role).toBe('system');
    expect(String(messages[0].content)).toContain('Custom system persona');
    expect(messages[1]).toEqual({ role: 'user', content: 'Halo AEGIS' });
    expect(messages[2]).toEqual({ role: 'assistant', content: 'Halo! Ada yang bisa dibantu?' });
    expect(messages[3]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'Jelaskan gambar ini' },
        { type: 'image_url', image_url: { url: 'data:image/webp;base64,BASE64DATA' } }
      ]
    });
    expect(messages.length).toBe(4);

    const bodyWithUsage = buildOpenAIChatRequestBody({
      model: '',
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
      systemInstruction: '',
      temperature: 0.7
    });
    expect(bodyWithUsage.model).toBe(DEFAULT_LOCAL_MODEL);
    expect(bodyWithUsage.stream).toBe(true);
    expect(bodyWithUsage.stream_options).toEqual({ include_usage: true });

    const bodyNoUsage = buildOpenAIChatRequestBody({
      model: 'qwen2.5:7b',
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
      systemInstruction: '',
      temperature: 0.5,
      includeUsage: false
    });
    expect(bodyNoUsage.stream_options).toBeUndefined();
    expect(shouldRetryWithoutStreamOptions(400, 'unknown field: stream_options')).toBe(true);
    expect(shouldRetryWithoutStreamOptions(500, 'stream_options')).toBe(false);
  });
});

describe('OpenAI SSE parser, <think> extraction, and small-model fallback', () => {
  it('parses reasoning_content, content deltas, usage, [DONE], comments, and malformed frames', () => {
    expect(parseOpenAISSEDataLine('')).toEqual({ kind: 'IGNORE' });
    expect(parseOpenAISSEDataLine(': keepalive')).toEqual({ kind: 'IGNORE' });
    expect(parseOpenAISSEDataLine('data: [DONE]')).toEqual({ kind: 'DONE' });
    expect(parseOpenAISSEDataLine('data: {broken')).toEqual({ kind: 'IGNORE' });

    const reasoningChunk = parseOpenAISSEDataLine(
      `data: ${JSON.stringify({
        model: 'deepseek-r1:8b',
        choices: [{ delta: { reasoning_content: 'Checking steps... ' } }]
      })}`
    );
    expect(reasoningChunk.kind).toBe('CHUNK');
    if (reasoningChunk.kind === 'CHUNK') {
      expect(reasoningChunk.model).toBe('deepseek-r1:8b');
      expect(reasoningChunk.reasoningDelta).toBe('Checking steps... ');
      expect(reasoningChunk.contentDelta).toBe('');
    }

    const answerChunk = parseOpenAISSEDataLine(
      `data: ${JSON.stringify({
        model: 'llama3.2:latest',
        choices: [{ delta: { content: 'Answer text.' }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 42,
          completion_tokens: 18,
          total_tokens: 60,
          completion_tokens_details: { reasoning_tokens: 7 }
        }
      })}`
    );
    expect(answerChunk.kind).toBe('CHUNK');
    if (answerChunk.kind === 'CHUNK') {
      expect(answerChunk.contentDelta).toBe('Answer text.');
      expect(answerChunk.finishReason).toBe('STOP'.toLowerCase());
      expect(answerChunk.usage).toEqual({
        promptTokens: 42,
        thoughtsTokens: 7,
        outputTokens: 18,
        totalTokens: 60
      });
    }

    const errLine = parseOpenAISSEDataLine(
      `data: ${JSON.stringify({ error: { code: 404, message: 'model not found' } })}`
    );
    expect(errLine.kind).toBe('ERROR');
  });

  it('extracts split <think> / <thought> blocks while preserving math and generics outside', () => {
    const parser = new ThinkTagStreamParser();
    const chunks = [
      '<thi',
      'nk>Step 1: check x < 5.\n',
      'Step 2: verify</th',
      'ink>\n\n',
      'If x < 5 then Map<string, number> works!'
    ];

    let thoughts = '';
    let answers = '';
    for (const chunk of chunks) {
      const res = parser.push(chunk);
      thoughts += res.thoughtDelta;
      answers += res.answerDelta;
    }
    const flushed = parser.flush();
    thoughts += flushed.thoughtDelta;
    answers += flushed.answerDelta;

    expect(thoughts).toBe('Step 1: check x < 5.\nStep 2: verify');
    expect(answers).toBe('If x < 5 then Map<string, number> works!');
  });

  it('handles small models with no <think> tags and flushes unclosed <think> cleanly', () => {
    const plainParser = new ThinkTagStreamParser();
    const out1 = plainParser.push('Direct 7B model response < 100ms.');
    const tail1 = plainParser.flush();
    expect(out1.thoughtDelta + tail1.thoughtDelta).toBe('');
    expect(out1.answerDelta + tail1.answerDelta).toBe('Direct 7B model response < 100ms.');

    const openParser = new ThinkTagStreamParser();
    const r1 = openParser.push('<THOUGHT>Partial reasoning');
    const r2 = openParser.flush();
    expect(r1.thoughtDelta + r2.thoughtDelta).toBe('Partial reasoning');
    expect(r1.answerDelta + r2.answerDelta).toBe('');
  });

  it('classifies offline, OLLAMA_ORIGINS CORS, missing model, and auth errors with secret redaction', () => {
    const offline = classifyLocalAIError({
      status: 0,
      rawMessage: 'Failed to fetch http://user:secretpass@localhost:11434/v1/chat/completions',
      endpointUrl: 'http://user:secretpass@localhost:11434/v1/chat/completions',
      model: 'llama3.2',
      isNetworkError: true
    });
    expect(offline.code).toBe('LOCAL_UNREACHABLE_OR_CORS');
    expect(offline.isCorsLikely).toBe(true);
    expect(offline.message).toContain('OLLAMA_ORIGINS');
    expect(offline.message).toContain('Sandbox');
    expect(offline.message).not.toContain('secretpass');

    const cors403 = classifyLocalAIError({
      status: 403,
      rawMessage: 'Forbidden',
      endpointUrl: 'http://127.0.0.1:11434/v1/chat/completions',
      model: 'qwen2.5:7b'
    });
    expect(cors403.code).toBe('LOCAL_CORS_ORIGIN_BLOCKED');
    expect(cors403.message).toContain('OLLAMA_ORIGINS');

    const missingModel = classifyLocalAIError({
      status: 404,
      rawMessage: 'model "qwen2.5:14b" not found',
      endpointUrl: 'http://localhost:11434/v1/chat/completions',
      model: 'qwen2.5:14b'
    });
    expect(missingModel.code).toBe('LOCAL_MODEL_NOT_FOUND');
    expect(missingModel.message).toContain('ollama pull qwen2.5:14b');

    const auth401 = classifyLocalAIError({
      status: 401,
      rawMessage: 'Unauthorized',
      endpointUrl: 'https://private-vllm.example.com/v1/chat/completions',
      model: 'mistral'
    });
    expect(auth401.code).toBe('LOCAL_AUTH_REQUIRED');
    expect(auth401.isAuthError).toBe(true);
  });

  it('generates isolated interactive sandbox replies with Classroom ergonomics and artifacts', () => {
    const classroomReply = buildInteractiveSandboxReply(
      'Tolong jelaskan apa itu fotosintesis',
      'CLASSROOM'
    );
    expect(classroomReply.thoughtText).toContain('Mode Sandbox');
    expect(classroomReply.answerText).toContain('Mode Latihan');

    const codeReply = buildInteractiveSandboxReply('Write a TypeScript function example', 'DOOMSDAY');
    expect(codeReply.artifact?.kind).toBe('CODE');
    expect(codeReply.artifact?.content).toContain('solveSandboxTask');

    const tableReply = buildInteractiveSandboxReply('Create a comparison table', 'OBSIDIAN_ARC');
    expect(tableReply.artifact?.kind).toBe('TABLE');
    expect(tableReply.artifact?.content).toContain('| Provider Mode |');
  });
});
