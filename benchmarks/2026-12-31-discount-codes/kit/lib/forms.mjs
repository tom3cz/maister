// The form answerer: each question form gets its first (recommended) option, never free text.
// Field shapes from the 2.5.1 OpenAPI document (Form.Field): string, multiselect, boolean,
// number, integer, external.

function whenHolds(when, answer) {
  return (when || []).every((w) => (w.op === 'neq' ? answer[w.key] !== w.value : answer[w.key] === w.value));
}

/**
 * @returns {{answer: object|null, picks: {key:string, value:any, label?:string}[], unanswerable: string[]}}
 *   answer is null when a required field could only be answered with free text.
 */
export function answerForm(form) {
  const answer = {};
  const picks = [];
  const unanswerable = [];
  let blocked = false;
  for (const f of form.fields || []) {
    if (f.hidden || !whenHolds(f.when, answer)) continue;
    let value;
    if ((f.type === 'string' || f.type === 'multiselect') && f.options?.length) {
      value = f.type === 'multiselect' ? [f.options[0].value] : f.options[0].value;
      picks.push({ key: f.key, value, label: f.options[0].label });
    } else if (f.type === 'boolean') {
      value = typeof f.default === 'boolean' ? f.default : true;
      picks.push({ key: f.key, value });
    } else if ((f.type === 'number' || f.type === 'integer') && typeof f.default === 'number') {
      value = f.default;
      picks.push({ key: f.key, value });
    } else {
      unanswerable.push(f.key);
      if (f.required !== false && f.type !== 'external') blocked = true;
      continue;
    }
    answer[f.key] = value;
  }
  return { answer: blocked ? null : answer, picks, unanswerable };
}

/** True when every value of the answer is one the form offers (an option, a boolean, a default). */
export function isOfferedAnswer(form, answer) {
  for (const [key, value] of Object.entries(answer || {})) {
    const f = (form.fields || []).find((x) => x.key === key);
    if (!f) return `${key}: no such field`;
    const options = (f.options || []).map((o) => o.value);
    const ok = f.type === 'boolean' ? typeof value === 'boolean'
      : f.type === 'multiselect' ? Array.isArray(value) && value.every((v) => options.includes(v))
        : f.type === 'number' || f.type === 'integer' ? value === f.default
          : options.includes(value);
    if (!ok) return `${key}: ${JSON.stringify(value)} is not an option`;
  }
  return null;
}
