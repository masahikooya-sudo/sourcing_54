import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT } from './prompt.js';

export const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-6';

/** API キー、または ant auth login のプロファイルがあるか */
export function hasCredentials(env = process.env) {
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE || env.ANTHROPIC_FEDERATION_RULE_ID) return true;
  return fs.existsSync(path.join(env.ANTHROPIC_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'anthropic'), 'configs'));
}

export class AgentError extends Error {}

let client;

export async function askClaude({ messages, onText, signal }) {
  client ??= new Anthropic();
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      // 安全分類で拒否された場合は、API 側で別モデルに切り替える
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM_PROMPT,
      messages,
    }, { signal });
    stream.on('text', onText);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new AgentError('この相談には回答を作成できませんでした。内容を変えてお試しください。');
    if (msg.stop_reason === 'max_tokens') throw new AgentError('回答が長くなりすぎて途中で止まりました。相談を分けてお試しください。');
    return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  } catch (e) {
    if (e instanceof AgentError || e instanceof Anthropic.APIUserAbortError) throw e;
    console.error('Claude API error:', e);
    if (e instanceof Anthropic.AuthenticationError) throw new AgentError('Claude API の認証に失敗しました。API キーの設定を確認してください。');
    if (e instanceof Anthropic.RateLimitError) throw new AgentError('Claude API の利用上限に達しました。しばらく待ってからお試しください。');
    if (e instanceof Anthropic.APIConnectionError) throw new AgentError('Claude API に接続できませんでした。ネットワークを確認してください。');
    if (e instanceof Anthropic.APIError) throw new AgentError(`Claude API がエラーを返しました（${e.status ?? '不明'}）。サーバーのログを確認してください。`);
    throw new AgentError('回答の作成中に問題が起きました。サーバーのログを確認してください。');
  }
}
