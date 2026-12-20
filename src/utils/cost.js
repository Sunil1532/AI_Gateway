const { pricing } = require('../config');
const valid = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 100000000;

function calculateCost(model, usage, rates = pricing[model]) {
  const empty = { promptTokens: 0, completionTokens: 0, totalTokens: 0, costMicros: 0 };
  if (!usage) return empty;
  if (!rates) throw Error('Missing model pricing');
  const promptTokens = usage.prompt_tokens;
  const completionTokens = usage.completion_tokens ?? 0;
  if (
    !valid(promptTokens) ||
    !valid(completionTokens) ||
    (usage.total_tokens == null && usage.completion_tokens == null)
  )
    return empty;
  const totalTokens = usage.total_tokens ?? promptTokens + completionTokens;
  if (!valid(totalTokens) || totalTokens < promptTokens + completionTokens) return empty;

  // The difference includes billable reasoning even when visible output is short.

  const costMicros = Math.ceil(
    (promptTokens * rates.inputPerMillion + (totalTokens - promptTokens) * rates.outputPerMillion) /
      1000000,
  );
  return { promptTokens, completionTokens, totalTokens, costMicros };
}

module.exports = { calculateCost };
