import { createAI } from 'agents/models/ai-sdk';
import { generateText, Output } from 'ai';
import { runTask } from './tasks.mjs';

// Service binding only. This worker has no access to team storage or mutation tools.
const worker = {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response(null, {status:405});
    try {
      const task = new URL(request.url).pathname.slice(1);
      const { input } = await request.json();
      if (typeof input !== 'string' || !input.trim() || input.length > (task === 'transcribe' ? 4000000 : task === 'web' ? 200 : 5000))
        return new Response(null, {status:400});
      if (task === 'web' && !env.TAVILY_API_KEY) return new Response(null, {status:503});
      const result = await runTask(task, input, {
        transcribe: audio => env.AI.run('@cf/openai/whisper-large-v3-turbo', {
          audio, language:'zh', task:'transcribe', initial_prompt:'飞盘，Kapok，持盘，倒盘，联防，切入，复盘。'
        }),
        generate: async ({schema, system, prompt}) => {
          const ai = createAI({binding:env.AI});
          const { output } = await generateText({
            model:ai(env.TEXT_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast'),
            system, prompt, output:Output.object({schema}), maxRetries:0,
            abortSignal:AbortSignal.timeout(15000)
          });
          return output;
        },
        search: async query => {
          const response = await fetch('https://api.tavily.com/search', {
            method:'POST', redirect:'error', signal:AbortSignal.timeout(8000),
            headers:{'Authorization':'Bearer '+env.TAVILY_API_KEY,'Content-Type':'application/json'},
            body: JSON.stringify({query, max_results:5, include_answer:false, include_raw_content:false})
          });
          if (!response.ok) throw Error('Search failed');
          return response.json();
        }
      });
      return Response.json(result,{headers:{'Cache-Control':'no-store'}});
    } catch { return new Response(null, {status:502}); }
  }
};
export default worker;
