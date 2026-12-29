// A single read-only, fixed-destination MCP call. Provider text is never sent
// to a model, interpreted as markup, or fed back to the command dispatcher.
const endpoint = 'https://mcp.parallel.ai/mcp';

export function parallelResults(body) {
  const messages = body.trimStart().startsWith('{') ? [body] :
    body.split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/)
      .filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n'));
  for (const message of messages) {
    if (!message || message === '[DONE]') continue;
    const {id, result, error} = JSON.parse(message);
    if (id !== 1) continue;
    if (error || result?.isError || !Array.isArray(result?.content)) throw Error('Search rejected');
    for (const block of result.content) {
      if (block.type !== 'text' || typeof block.text !== 'string') continue;
      const {results} = JSON.parse(block.text);
      if (!Array.isArray(results)) continue;
      return {results:results.map(item=>({
        title:item?.title, url:item?.url,
        content:Array.isArray(item?.excerpts) ? item.excerpts.filter(x=>typeof x==='string').join(' ')
          .replace(/[#*_]+/g,'').replace(/\s+/g,' ').trim() : '',
      }))};
    }
    throw Error('Unrecognized search response');
  }
  throw Error('Missing search response');
}

export async function webSearch(query, env, send = fetch) {
  const options = {method:'POST', redirect:'manual', signal:AbortSignal.timeout(11000)};
  const json = {'Content-Type':'application/json'};
  // Never forward a failed query to a second provider.
  if (env.TAVILY_API_KEY) {
    const response = await send('https://api.tavily.com/search', {...options,
      headers:{...json,Authorization:'Bearer '+env.TAVILY_API_KEY},
      body:JSON.stringify({query,max_results:5,include_answer:false,include_raw_content:false})});
    if (!response.ok) throw Error('Search unavailable');
    return response.json();
  }
  const response = await send(endpoint, {...options,
    headers:{...json,Accept:'application/json, text/event-stream',
      ...(env.PARALLEL_API_KEY ? {'x-api-key':env.PARALLEL_API_KEY} : {})},
    body: JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
      params:{name:'web_search',arguments:{objective:query,search_queries:[query]}}}),
  });
  if (!response.ok) throw Error('Search unavailable');
  return parallelResults(await response.text());
}
