// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// https://webmachinelearning.github.io/webmcp/#toolmanagertool
// Older implementations take a flat descriptor on document or navigator.
export function registrar(scope) {
  const manager = scope.toolManager;
  if (typeof manager?.registerTool === 'function') {
    return ({ name, execute, ...properties }) => manager.registerTool({
      name, execute, naturalLanguageProperties: { ...properties, outputSchema: { type: 'object' } },
    });
  }
  for (const context of [scope.document?.modelContext, scope.navigator?.modelContext]) {
    if (typeof context?.registerTool === 'function') return tool => context.registerTool(tool);
  }
  return null;
}
