import dotenv from 'dotenv';
dotenv.config();
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';

const elevenLabsApiKey = process.env.Eleven_API_KEY;
const elevenlabs = new ElevenLabsClient({ apiKey: elevenLabsApiKey });

async function testTTS() {
  console.log('Testing ElevenLabs TTS with different approaches...\n');

  // Test 1: Get available voices first
  try {
    console.log('1. Getting available voices...');
    const voicesResponse = await elevenlabs.voices.getAll();
    console.log('Voices response:', typeof voicesResponse);
    console.log('Voices response keys:', Object.keys(voicesResponse));
    
    // Handle different response structures
    let voices = [];
    if (Array.isArray(voicesResponse)) {
      voices = voicesResponse;
    } else if (voicesResponse.voices && Array.isArray(voicesResponse.voices)) {
      voices = voicesResponse.voices;
    } else if (voicesResponse.data && Array.isArray(voicesResponse.data)) {
      voices = voicesResponse.data;
    }
    
    console.log(`Found ${voices.length} voices`);
    
    if (voices.length > 0) {
      console.log('First few voices:');
      voices.slice(0, 3).forEach((voice, index) => {
        console.log(`${index + 1}. ${voice.name || voice.voice_name} (ID: ${voice.voiceId || voice.voice_id})`);
        console.log(`   Category: ${voice.category || 'Unknown'}`);
      });
      
      // Find a multilingual voice
      const multilingualVoice = voices.find(v => 
        (v.category === 'multilingual') || 
        (v.name && v.name.toLowerCase().includes('multilingual')) ||
        (v.voice_name && v.voice_name.toLowerCase().includes('multilingual'))
      );
      
      const testVoice = multilingualVoice || voices[0];
      const voiceId = testVoice.voiceId || testVoice.voice_id;
      
      console.log(`\nUsing voice: ${testVoice.name || testVoice.voice_name} (${voiceId})`);
      
      // Test 2: Try with simple English text first
      console.log('\n2. Testing with simple English text...');
      try {
        const audioStream = await elevenlabs.textToSpeech.stream(voiceId, {
          text: "Hello, this is a test.",
          modelId: "eleven_multilingual_v2",
          outputFormat: "mp3_44100_128"
        });
        console.log('✅ English TTS successful!');
      } catch (err) {
        console.log('❌ English TTS failed:', err.message);
        console.log('Status:', err.statusCode);
      }
      
      // Test 3: Try with the exact Arabic text from your error
      console.log('\n3. Testing with Arabic text: زَابْ زَابْ');
      try {
        const audioStream = await elevenlabs.textToSpeech.stream(voiceId, {
          text: "زَابْ زَابْ",
          modelId: "eleven_multilingual_v2",
          outputFormat: "mp3_44100_128"
        });
        console.log('✅ Arabic TTS successful!');
      } catch (err) {
        console.log('❌ Arabic TTS failed:', err.message);
        console.log('Status:', err.statusCode);
        
        // Test 4: Try without model specification
        console.log('\n4. Testing without model specification...');
        try {
          const audioStream = await elevenlabs.textToSpeech.stream(voiceId, {
            text: "زَابْ زَابْ",
            outputFormat: "mp3_44100_128"
          });
          console.log('✅ Arabic TTS without model successful!');
        } catch (err2) {
          console.log('❌ Arabic TTS without model failed:', err2.message);
          console.log('Status:', err2.statusCode);
          
          // Test 5: Try with different model
          console.log('\n5. Testing with different model...');
          try {
            const audioStream = await elevenlabs.textToSpeech.stream(voiceId, {
              text: "زَابْ زَابْ",
              modelId: "eleven_monolingual_v1",
              outputFormat: "mp3_44100_128"
            });
            console.log('✅ Arabic TTS with monolingual model successful!');
          } catch (err3) {
            console.log('❌ Arabic TTS with monolingual model failed:', err3.message);
            console.log('Status:', err3.statusCode);
          }
        }
      }
      
      // Test 6: Try with the original voice ID
      console.log('\n6. Testing with original voice ID: OfGMGmhShO8iL9jCkXy8');
      try {
        const audioStream = await elevenlabs.textToSpeech.stream("OfGMGmhShO8iL9jCkXy8", {
          text: "زَابْ زَابْ",
          modelId: "eleven_multilingual_v2",
          outputFormat: "mp3_44100_128"
        });
        console.log('✅ Original voice ID TTS successful!');
      } catch (err) {
        console.log('❌ Original voice ID TTS failed:', err.message);
        console.log('Status:', err.statusCode);
        console.log('This confirms the voice ID is the issue!');
      }
      
    } else {
      console.log('No voices found. Full response:');
      console.log(JSON.stringify(voicesResponse, null, 2));
    }
    
  } catch (error) {
    console.error('Error getting voices:', error.message);
    console.error('Full error:', error);
  }
}

testTTS(); 