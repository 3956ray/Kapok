import { createAI } from 'agents/models/ai-sdk';
import { generateText, Output } from 'ai';
import { runTask } from './tasks.mjs';
import { webSearch } from './search.mjs';

// Service binding only. This worker has no access to team storage or mutation tools.
const worker = {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response(null, {status:405});
    try {
      const task = new URL(request.url).pathname.slice(1);
      const { input, context } = await request.json();
      if (typeof input !== 'string' || !input.trim() || input.length > (task === 'transcribe' ? 4000000 : task === 'web' ? 200 : 5000))
        return new Response(null, {status:400});
      if (task==='transcribe' && !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) return new Response(null,{status:400});
      const result = await runTask(task, input, {
        transcribe: audio => env.AI.run('@cf/openai/whisper-large-v3-turbo', {
          audio, language:'zh', task:'transcribe', vad_filter:true, condition_on_previous_text:false,
          hallucination_silence_threshold:1, initial_prompt:'以下是简体中文的飞盘队训练复盘。注意破联防，耐心倒盘，及时沟通。'
        }),
        generate: async ({schema, system, prompt}) => {
          const ai = createAI({binding:env.AI});
          const { output } = await generateText({
            model:ai(env.TEXT_MODEL || '@cf/openai/gpt-oss-20b'),
            system, prompt, output:Output.object({schema}), reasoning:'low', maxRetries:0, temperature:0,
            abortSignal:AbortSignal.timeout(15000)
          });
          return output;
        },
        context:task==='interpret'?context:undefined,
        search: query => webSearch(query,env)
      });
      return Response.json(result,{headers:{'Cache-Control':'no-store'}});
    } catch {
      // Never include prompts, recordings, search results or provider errors in failure responses.
      return new Response(null,{status:502});
    }
  }
};
export default worker;
