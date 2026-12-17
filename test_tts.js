import { config, Problem, speechModels } from './src/config.js';
import { voiceAccess } from './src/speech.js';
import { cue } from './src/simulation.js';

if (!process.argv.includes('--live')) {
  console.log('Simulation only. WAV cue bytes', cue().length);
} else {
  try {
    const cfg = config();
    await voiceAccess(cfg, cfg.voice, speechModels[0], AbortSignal.timeout(cfg.timeout));
    console.log('Voice metadata accessible. Use a private dashboard test to check synthesis compatibility.');
  } catch (error) {
    console.error(error instanceof Problem ? error.message : 'Voice lookup failed');
    process.exitCode = 1;
  }
}
