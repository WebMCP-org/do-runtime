const stages = ["seedling", "sprig", "houseplant", "rainforest"];

export function stageFor(drops: number) {
  return stages[Math.min(drops, stages.length - 1)];
}
