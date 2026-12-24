export const PROVIDERS = {
  nvidia: {
    name: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    keyEnv: 'NVIDIA_API_KEY',
    defaultRpm: 35,
  },
  gemini: {
    name: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    defaultRpm: 25,
  },
};

export function getProvider(name) {
  const provider = PROVIDERS[name];
  if (!provider) throw new Error(`unknown provider "${name}" (expected one of: ${Object.keys(PROVIDERS).join(', ')})`);
  return provider;
}
