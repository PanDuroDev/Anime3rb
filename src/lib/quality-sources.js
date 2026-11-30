export function filterFreeSources(sources) {
  if (!Array.isArray(sources)) return [];

  return sources.filter((source) => {
    if (!source || typeof source !== "object") return false;
    const label = typeof source.label === "string" ? source.label : "";
    return source.premium !== true && !/\\bpremium\\b/i.test(label);
  });
}
