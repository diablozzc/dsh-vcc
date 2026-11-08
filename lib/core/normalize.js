/**
 * Normalize DSH session surface events (or plain messages) into the stable
 * block list the rest of the pure core reads.
 *
 * Ported from pi-vcc's `src/core/normalize.ts` + `types.ts` (MIT, (c) sting8k),
 * adapted to DSH's vocabulary:
 *  - a tool call's `arguments` arrives as a JSON **string**, not an object
 *  - a user message the user did not write carries a non-`user` `source.kind`
 *    (runtime-context snapshots, relayed subagent messages, our own
 *    compaction checkpoints); it is marked `injected`
 *
 * Block kinds (see GLOSSARY / pi-vcc types):
 *   user        { text, injected?, sourceIndex? }
 *   assistant   { text, sourceIndex? }
 *   tool_call   { name, args, malformed?, argsRaw?, sourceIndex? }
 *   tool_result { name, text, isError?, sourceIndex? }
 *   bash        { command, output, exitCode, isError?, sourceIndex? }
 *
 * `sourceIndex` is the session-global reference number the Brief transcript
 * prints as `(#N)`. For events it is the session event seq (already
 * session-global and stable across compactions); for plain messages it is the
 * message's position.
 */

/** Tool names whose `command` argument makes a call a shell block. */
const SHELL_TOOL_NAMES = new Set(['bash', 'pwsh', 'pwsh_persistent', 'sh', 'shell', 'terminal']);

/** Tool name for one call id, so a result can be attributed after the fact. */
const EMPTY_ARGS = Object.freeze({});

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let text = '';
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') text += block.text;
  }
  return text;
};

/** Parse a tool call's argument payload; never drop the call on failure. */
const parseArguments = (raw) => {
  if (isRecord(raw)) return { args: raw, malformed: false, argsRaw: '' };
  if (typeof raw !== 'string' || raw.trim() === '') return { args: EMPTY_ARGS, malformed: false, argsRaw: '' };
  try {
    const parsed = JSON.parse(raw);
    if (isRecord(parsed)) return { args: parsed, malformed: false, argsRaw: '' };
  } catch {
    // fall through: keep the call, mark it unparsed
  }
  return { args: EMPTY_ARGS, malformed: true, argsRaw: raw };
};

const shellCommandOf = (name, args) => {
  if (!SHELL_TOOL_NAMES.has(name)) return null;
  const command = args && typeof args.command === 'string' ? args.command.trim() : '';
  return command === '' ? null : command;
};

/**
 * Create the collector that folds call events/parts into blocks, pairing the
 * results that follow them.
 */
const createCollector = (refKind) => {
  const blocks = [];
  /** callId -> { index, name } for every emitted tool call awaiting a result. */
  const pending = new Map();

  const pushToolCall = (name, rawArguments, sourceIndex, callId) => {
    if (typeof callId === 'string' && callId !== '' && pending.has(callId)) return;
    const { args, malformed, argsRaw } = parseArguments(rawArguments);
    const command = malformed ? null : shellCommandOf(name, args);
    const block = command === null
      ? { kind: 'tool_call', name, args, malformed, refKind, ...(argsRaw === '' ? {} : { argsRaw }), ...(typeof sourceIndex === 'number' ? { sourceIndex } : {}) }
      : { kind: 'bash', command, output: '', exitCode: undefined, isError: false, refKind, ...(typeof sourceIndex === 'number' ? { sourceIndex } : {}) };
    const index = blocks.push(block) - 1;
    if (typeof callId === 'string' && callId !== '') pending.set(callId, { index, name });
    return index;
  };

  const pushToolResult = (callId, text, isError, sourceIndex) => {
    const call = typeof callId === 'string' ? pending.get(callId) : undefined;
    if (call !== undefined) {
      pending.delete(callId);
      const original = blocks[call.index];
      if (original.kind === 'bash') {
        blocks[call.index] = { ...original, output: text, isError: isError === true };
        return;
      }
    }
    blocks.push({
      kind: 'tool_result',
      refKind,
      name: call?.name ?? '',
      text,
      ...(isError === true ? { isError: true } : {}),
      ...(typeof sourceIndex === 'number' ? { sourceIndex } : {}),
    });
  };

  const pushUser = (text, sourceKind, sourceIndex) => {
    if (text.trim() === '') return;
    const injected = sourceKind !== undefined && sourceKind !== 'user';
    blocks.push({
      kind: 'user',
      refKind,
      text,
      ...(injected ? { injected: true } : {}),
      ...(injected && typeof sourceKind === 'string' ? { sourceKind } : {}),
      ...(typeof sourceIndex === 'number' ? { sourceIndex } : {}),
    });
  };

  const pushAssistantContent = (content, sourceIndex) => {
    if (typeof content === 'string') {
      if (content.trim() !== '') blocks.push({ kind: 'assistant', text: content, refKind, ...(typeof sourceIndex === 'number' ? { sourceIndex } : {}) });
      return;
    }
    if (!Array.isArray(content)) return;
    const text = textOf(content);
    if (text.trim() !== '') blocks.push({ kind: 'assistant', text, refKind, ...(typeof sourceIndex === 'number' ? { sourceIndex } : {}) });
    for (const block of content) {
      if (!isRecord(block) || block.type !== 'tool-call') continue;
      pushToolCall(typeof block.name === 'string' ? block.name : 'tool', block.arguments, sourceIndex, block.id);
    }
  };

  return { blocks, pushUser, pushAssistantContent, pushToolCall, pushToolResult };
};

const isSessionEvent = (value) => isRecord(value) && typeof value.type === 'string' && typeof value.seq === 'number';

/**
 * Normalize a list of DSH `SessionEvent`s.
 * Only the surface-visible event types carry conversation content; log-only
 * events (`turn/start`, `request/header`, `tool/call`, ...) are inspected only
 * to pair a result with its call name.
 */
export const normalizeEvents = (events) => {
  const collector = createCollector('seq');
  for (const event of events ?? []) {
    if (!isSessionEvent(event)) continue;
    const data = isRecord(event.data) ? event.data : {};
    switch (event.type) {
      case 'user/message': {
        const source = isRecord(data.source) ? data.source : {};
        collector.pushUser(textOf(data.content), source.kind, event.seq);
        break;
      }
      case 'assistant/message': {
        const message = isRecord(data.message) ? data.message : {};
        collector.pushAssistantContent(message.content, event.seq);
        break;
      }
      case 'tool/call': {
        collector.pushToolCall(
          typeof data.name === 'string' ? data.name : 'tool',
          data.arguments,
          event.seq,
          data.callId,
        );
        break;
      }
      case 'tool/result': {
        const message = isRecord(data.message) ? data.message : {};
        const source = isRecord(message.source) ? message.source : {};
        const callId = typeof message.toolCallId === 'string' ? message.toolCallId : source.callId;
        collector.pushToolResult(callId, textOf(message.content), message.isError === true, event.seq);
        break;
      }
      default:
        break;
    }
  }
  return collector.blocks;
};

/** Normalize a list of DSH `Message`s (positional `sourceIndex`). */
export const normalizeMessages = (messages) => {
  // A positional index is NOT a session-global seq, so these blocks must never
  // render a `#N` reference.
  const collector = createCollector('position');
  (messages ?? []).forEach((message, index) => {
    if (!isRecord(message)) return;
    const source = isRecord(message.source) ? message.source : {};
    switch (message.role) {
      case 'user':
        collector.pushUser(textOf(message.content), source.kind, index);
        break;
      case 'assistant':
        collector.pushAssistantContent(message.content, index);
        break;
      case 'tool':
        collector.pushToolResult(
          typeof message.toolCallId === 'string' ? message.toolCallId : source.callId,
          textOf(message.content),
          message.isError === true,
          index,
        );
        break;
      default:
        break;
    }
  });
  return collector.blocks;
};

/**
 * Normalize either an event list or a message list, detected per item.
 * The core is usually fed events (they carry the session-global seq we cite),
 * but a caller holding plain `Message`s gets the same block vocabulary with
 * positional references.
 */
export const normalize = (input) => {
  const list = Array.isArray(input) ? input : [];
  const first = list.find((item) => isRecord(item));
  if (first === undefined) return [];
  return typeof first.seq === 'number' && typeof first.type === 'string'
    ? normalizeEvents(list)
    : normalizeMessages(list);
};

