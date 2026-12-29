const test = require('node:test');
const assert = require('node:assert/strict');
const { createGroupModeration } = require('../src/commands/group-moderation');

test('group auto-translation sends a translated copy without altering the original message', async () => {
  const calls=[];
  const policy={autotranslate:{enabled:true,language:'es'}};
  const sock={
    user:{id:'263700000000@s.whatsapp.net'},
    groupMetadata:async()=>({participants:[
      {id:'263700000000@s.whatsapp.net',admin:'admin'},
      {id:'263711111111@s.whatsapp.net',admin:null}
    ]}),
    sendMessage:async(...args)=>calls.push(args),
    groupParticipantsUpdate:async()=>[],
    sendPresenceUpdate:async()=>{}
  };
  const runtime={
    groupSettings:{getAll:async()=>policy,set:async()=>{}},
    aiTranslateText:async(text,language)=>{assert.equal(text,'Hello group');assert.equal(language,'es');return 'Hola grupo';},
    isOwner:()=>false,
    logger:{warn(){},info(){},error(){}}
  };
  const moderation=createGroupModeration({sock,runtime});
  const handled=await moderation.handle({
    key:{remoteJid:'12345@g.us',participant:'263711111111@s.whatsapp.net',id:'msg-1',fromMe:false},
    message:{conversation:'Hello group'}
  },'Hello group');
  assert.equal(handled,false);
  assert.ok(calls.some(([,payload])=>payload.text.includes('Hola grupo')));
});
