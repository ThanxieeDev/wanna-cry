'use strict';

const crypto = require('node:crypto');

function unwrap(message) {
  let current = message || {};
  for (let i = 0; i < 6; i++) {
    const nested = current.ephemeralMessage?.message || current.viewOnceMessage?.message || current.viewOnceMessageV2?.message || current.viewOnceMessageV2Extension?.message || current.documentWithCaptionMessage?.message;
    if (!nested) break;
    current = nested;
  }
  return current;
}


function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return null;
    if (/^(0|10|127|169\.254|192\.168)\./.test(host)) return null;
    if (host.includes(':') && (host === '::1' || /^(fc|fd|fe80)/i.test(host))) return null;
    const parts=host.split('.').map(Number);
    if(parts.length===4&&parts.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&(parts[0]===172&&parts[1]>=16&&parts[1]<=31||parts[0]===100&&parts[1]>=64&&parts[1]<=127||parts[0]>=224))return null;
    return url;
  } catch { return null; }
}

async function fetchSafe(value, options = {}) {
  let current=safeHttpsUrl(String(value));
  if(!current)throw new Error('Unsafe URL');
  for(let redirects=0;redirects<=5;redirects++){
    const response=await fetch(current,{...options,redirect:'manual'});
    if(response.status>=300&&response.status<400){const location=response.headers.get('location');if(!location)throw new Error('Redirect missing location');current=safeHttpsUrl(new URL(location,current).toString());if(!current)throw new Error('Unsafe redirect target');continue;}
    return response;
  }
  throw new Error('Too many redirects');
}

async function readLimitedBody(response, maxBytes) {
  const declared=Number(response.headers.get('content-length')||0);
  if(declared>maxBytes)throw new Error('Download exceeds the size limit.');
  const chunks=[];let total=0;
  for await (const chunk of response.body) { const buffer=Buffer.from(chunk); total+=buffer.length; if(total>maxBytes)throw new Error('Download exceeds the size limit.'); chunks.push(buffer); }
  return Buffer.concat(chunks,total);
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]);
}

function installMediaCommands({ sock, runtime, register, commands }) {
  async function getMedia(ctx, allowed = ['image', 'sticker']) {
    const source = ctx.quotedMessage ? { key: ctx.quotedKey, message: ctx.quotedMessage } : ctx.msg;
    if (!source?.message || !source?.key?.id) return null;
    const content = unwrap(source.message);
    const kind = content.imageMessage ? 'image' : content.stickerMessage ? 'sticker' : content.videoMessage ? 'video' : content.audioMessage ? 'audio' : content.documentMessage ? 'document' : null;
    if (!kind || !allowed.includes(kind)) return null;
    const media = content.imageMessage || content.stickerMessage || content.videoMessage || content.audioMessage || content.documentMessage;
    if (Number(media.fileLength) > 15 * 1024 * 1024) throw new Error('Media exceeds the 15 MB processing limit.');
    const baileys = await import('@whiskeysockets/baileys');
    const buffer = await baileys.downloadMediaMessage(source, 'buffer', {}, { logger: runtime.logger });
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 15 * 1024 * 1024) throw new Error('Media is empty or exceeds the 15 MB processing limit.');
    return { source, content, kind, media, buffer, mime: media.mimetype || (kind === 'sticker' ? 'image/webp' : 'application/octet-stream') };
  }
  runtime.getMedia = getMedia;

  async function sendImage(ctx, transform, caption = 'Processed by WANNA-CRY THANXIEE', format = 'png') {
    const media = await getMedia(ctx);
    if (!media) return ctx.reply('Reply to an image or sticker, or attach one with the command.');
    const sharp = (await import('sharp')).default;
    const pipeline = await transform(sharp(media.buffer, { limitInputPixels: 40_000_000 }));
    const output = await (format === 'jpeg' ? pipeline.jpeg({ quality: 62, mozjpeg: true }) : pipeline.png()).toBuffer();
    if (output.length > 10 * 1024 * 1024) return ctx.reply('Processed image exceeds the 10 MB send limit.');
    return sock.sendMessage(ctx.chat, { image: output, caption }, { quoted: ctx.msg });
  }

  async function createStickerBuffer(buffer) {
    const sharp = (await import('sharp')).default;
    const output = await sharp(buffer, { limitInputPixels: 40_000_000 }).rotate().resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 82, effort: 4 }).toBuffer();
    if (output.length > 1 * 1024 * 1024) throw new Error('Sticker exceeds WhatsApp size limits.');
    return output;
  }
  async function makeSticker(buffer, chat, quoted) {
    const output=await createStickerBuffer(buffer);
    await sock.sendMessage(chat, { sticker: output }, quoted ? { quoted } : undefined);
    return output;
  }
  runtime.createStickerBuffer=createStickerBuffer;

  runtime.makeStickerFromMessage = async (message, chat) => {
    const media = await getMedia({ msg: message, quotedMessage: null, quotedKey: null });
    if (!media || !['image'].includes(media.kind)) return false;
    await makeSticker(media.buffer, chat, message);
    return true;
  };

  register('compress', 'Compress a replied-to image', async ctx => sendImage(ctx, image => image.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }), 'Compressed image', 'jpeg'));
  register('enhance', 'Improve contrast and sharpness of a replied-to image', async ctx => sendImage(ctx, image => image.normalize().sharpen()));
  register('crop', 'Crop a replied-to image using optional left top width height', async ctx => sendImage(ctx, async image => {
    const meta = await image.metadata(); const [left, top, width, height] = ctx.args.map(Number);
    if (ctx.args.length >= 4 && [left, top, width, height].every(Number.isFinite) && left >= 0 && top >= 0 && width > 0 && height > 0 && left + width <= meta.width && top + height <= meta.height) return image.extract({ left, top, width, height });
    const side = Math.min(meta.width, meta.height); return image.extract({ left: Math.floor((meta.width - side) / 2), top: Math.floor((meta.height - side) / 2), width: side, height: side });
  }));
  register('resize', 'Resize a replied-to image to width and height', async ctx => sendImage(ctx, image => {
    const width = Math.max(16, Math.min(2000, Number(ctx.args[0]) || 512)); const height = Math.max(16, Math.min(2000, Number(ctx.args[1]) || width));
    return image.resize(width, height, { fit: 'inside', withoutEnlargement: true });
  }));
  register('blur', 'Blur a replied-to image', async ctx => sendImage(ctx, image => image.blur(Math.max(1, Math.min(20, Number(ctx.args[0]) || 6)))));
  register('blurimage', 'Alias for blur', async ctx => commands.get('blur').handler(ctx));
  register('pixelate', 'Pixelate a replied-to image', async ctx => sendImage(ctx, async image => { const meta = await image.metadata(); const width = Math.max(1, Math.floor(meta.width / 24)); const height = Math.max(1, Math.floor(meta.height / 24)); const sharp = (await import('sharp')).default; const tiny = await image.resize(width, height, { fit: 'fill' }).png().toBuffer(); return sharp(tiny).resize(meta.width, meta.height, { kernel: 'nearest' }); }));
  register('invert', 'Invert a replied-to image', async ctx => sendImage(ctx, image => image.negate()));
  register('flip', 'Flip a replied-to image horizontally or vertically', async ctx => sendImage(ctx, image => String(ctx.args[0] || 'horizontal').toLowerCase() === 'vertical' ? image.flip() : image.flop()));
  register('rotate', 'Rotate a replied-to image by 90, 180 or 270 degrees', async ctx => sendImage(ctx, image => image.rotate([90, 180, 270].includes(Number(ctx.args[0])) ? Number(ctx.args[0]) : 90)));
  register('sharpen', 'Sharpen a replied-to image', async ctx => sendImage(ctx, image => image.sharpen()));
  register('grayscale', 'Convert a replied-to image to grayscale', async ctx => sendImage(ctx, image => image.grayscale()));
  register('circle', 'Create a circular crop from a replied-to image', async ctx => sendImage(ctx, async image => {
    const sharp = (await import('sharp')).default; const base = await image.resize(512, 512, { fit: 'cover' }).png().toBuffer();
    const mask = Buffer.from('<svg width="512" height="512"><circle cx="256" cy="256" r="256" fill="#fff"/></svg>');
    return sharp(base).composite([{ input: mask, blend: 'dest-in' }]);
  }));
  register('stickermaker', 'Create a WhatsApp sticker from a replied-to image', async ctx => { const media = await getMedia(ctx); if (!media) return ctx.reply('Reply to an image or sticker to create a sticker.'); try { await makeSticker(media.buffer, ctx.chat, ctx.msg); } catch { return ctx.reply('Could not create the sticker. Check the image format and size.'); } });
  register('sticker', 'Create a WhatsApp sticker from a replied-to image', async ctx => commands.get('stickermaker').handler(ctx));
  register('s', 'Alias for sticker maker', async ctx => commands.get('stickermaker').handler(ctx));
  register('stickerresize', 'Resize a replied-to image into WhatsApp sticker dimensions', async ctx => commands.get('stickermaker').handler(ctx));
  register('toimg', 'Convert a replied-to sticker or image to PNG', async ctx => sendImage(ctx, image => image.resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })));
  register('tomedia', 'Send replied-to media as a document attachment', async ctx => { const media = await getMedia(ctx, ['image','sticker','video','audio','document']); if (!media) return ctx.reply('Reply to an image, sticker, video, audio or document.'); const ext = media.mime.split('/')[1]?.split(';')[0] || 'bin'; return sock.sendMessage(ctx.chat, { document: media.buffer, mimetype: media.mime, fileName: `thanxiee-media.${ext}` }, { quoted: ctx.msg }); });
  register('quoted', 'Resend quoted media as a document', async ctx => commands.get('tomedia').handler(ctx));
  register('take', 'Save replied-to media in private Supabase Storage', async ctx => { const media = await getMedia(ctx, ['image','sticker','video','audio','document']); if (!media) return ctx.reply('Reply to media to save it.'); try { const ext = media.mime.split('/')[1]?.split(';')[0] || 'bin'; const path = `saved/${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${ext}`; const result = await runtime.storage.upload(runtime.sessionId, path, media.buffer, media.mime, { upsert: false }); return ctx.reply(`Saved to private storage: ${result.path}\nIndependent B2 backup: ${result.backupStatus === 'stored' ? 'saved' : result.backupStatus === 'failed' ? 'failed — primary Supabase copy is safe' : 'not configured'}`); } catch { return ctx.reply('Could not save this media to Supabase Storage.'); } }, { ownerOnly: true });
  register('getsticker', 'Resend a replied-to sticker', async ctx => { const media = await getMedia(ctx, ['sticker']); if (!media) return ctx.reply('Reply to a sticker.'); return sock.sendMessage(ctx.chat, { sticker: media.buffer }, { quoted: ctx.msg }); });
  register('stickerinfo', 'Show metadata for a replied-to sticker', async ctx => { const media = await getMedia(ctx, ['sticker']); if (!media) return ctx.reply('Reply to a sticker.'); const sharp = (await import('sharp')).default; const meta = await sharp(media.buffer).metadata(); return ctx.reply(`Sticker info\nFormat: ${meta.format}\nSize: ${meta.width}×${meta.height}\nBytes: ${media.buffer.length}`); });
  register('stickertext', 'Create a text-based WhatsApp sticker', async ctx => { const text = ctx.args.join(' ').trim().slice(0, 80); if (!text) return ctx.reply(`Usage: ${runtime.prefix}stickertext your text`); try { const sharp = (await import('sharp')).default; const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" rx="48" fill="#15291f"/><text x="256" y="256" fill="#ffffff" font-size="42" font-family="Arial" font-weight="bold" text-anchor="middle" dominant-baseline="middle">${escapeXml(text)}</text></svg>`; const buffer = await sharp(Buffer.from(svg)).webp({ quality: 82 }).toBuffer(); await sock.sendMessage(ctx.chat, { sticker: buffer }, { quoted: ctx.msg }); } catch { return ctx.reply('Could not create the text sticker.'); } });
  register('readqr', 'Decode a QR code from a replied-to image', async ctx => { const media = await getMedia(ctx); if (!media) return ctx.reply('Reply to an image containing a QR code.'); try { const sharp = (await import('sharp')).default; const jsQR = (await import('jsqr')).default; const { data, info } = await sharp(media.buffer).resize({ width: 1400, height: 1400, fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); const result = jsQR(new Uint8ClampedArray(data), info.width, info.height); return ctx.reply(result?.data ? `QR CONTENT\n${result.data.slice(0,2000)}` : 'No QR code was detected.'); } catch { return ctx.reply('Could not decode this image.'); } });
  register('download','Download a direct public HTTPS file URL (maximum 25 MB)',async ctx=>{const url=safeHttpsUrl(ctx.args[0]);if(!url)return ctx.reply(`Usage: ${runtime.prefix}download https://public-host/file (direct file URLs only)`);try{const response=await fetchSafe(url,{signal:AbortSignal.timeout(30_000)});if(!response.ok)return ctx.reply('The download URL is unavailable or redirected to an unsafe destination.');const mime=(response.headers.get('content-type')||'application/octet-stream').split(';')[0];if(!/^(image|video|audio)\//.test(mime)&&mime!=='application/pdf'&&mime!=='application/zip'&&mime!=='application/octet-stream')return ctx.reply('This file type is not supported.');const buffer=await readLimitedBody(response,25*1024*1024);const ext=mime.split('/')[1]?.replace(/[^a-z0-9.+-]/gi,'')||'bin';return sock.sendMessage(ctx.chat,{document:buffer,mimetype:mime,fileName:`download.${ext}`},{quoted:ctx.msg});}catch{return ctx.reply('Download failed or exceeded the 25 MB limit. Use direct file URLs only; social-media extraction providers are not configured.');}});
  register('video','Download a direct public HTTPS video file',async ctx=>{const url=safeHttpsUrl(ctx.args[0]);if(!url)return ctx.reply(`Usage: ${runtime.prefix}video https://public-host/video.mp4`);try{const response=await fetchSafe(url,{signal:AbortSignal.timeout(30_000)});if(!response.ok)return ctx.reply('The video URL is unavailable or unsafe.');const mime=(response.headers.get('content-type')||'').split(';')[0];if(!mime.startsWith('video/'))return ctx.reply('The URL did not return a video file.');const buffer=await readLimitedBody(response,25*1024*1024);return sock.sendMessage(ctx.chat,{video:buffer,mimetype:mime,caption:'Downloaded direct video file.'},{quoted:ctx.msg});}catch{return ctx.reply('Video download failed or exceeded the 25 MB limit.');}});
  register('tourl','Upload quoted media to private storage and return a temporary signed URL',async ctx=>{const media=await getMedia(ctx,['image','sticker','video','audio','document']);if(!media)return ctx.reply('Reply to media to create a temporary URL.');try{const ext=media.mime.split('/')[1]?.split(';')[0]||'bin';const path=`shared/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;await runtime.storage.upload(runtime.sessionId,path,media.buffer,media.mime,{upsert:false});const signed=await runtime.storage.signedUrl(runtime.sessionId,path,3600);return ctx.reply(`Temporary private link (expires in 1 hour):\n${signed}`);}catch{return ctx.reply('Could not create a temporary private media link.');}});
  register('removebg','Remove an image background using the optional remove.bg API',async ctx=>{const media=await getMedia(ctx);if(!media)return ctx.reply('Reply to an image to remove its background.');if(!process.env.REMOVE_BG_API_KEY)return ctx.reply('Background removal requires REMOVE_BG_API_KEY and a remove.bg account.');try{const form=new FormData();form.append('image_file',new Blob([media.buffer],{type:media.mime}),'input-image');form.append('size','auto');const response=await fetch('https://api.remove.bg/v1.0/removebg',{method:'POST',headers:{'X-Api-Key':process.env.REMOVE_BG_API_KEY},body:form,signal:AbortSignal.timeout(45_000)});if(!response.ok)return ctx.reply('remove.bg rejected the request. Check API quota and key.');const output=Buffer.from(await response.arrayBuffer());if(!output.length||output.length>10*1024*1024)return ctx.reply('Background-removed image exceeds the send limit.');return sock.sendMessage(ctx.chat,{image:output,caption:'Background removed.'},{quoted:ctx.msg});}catch{return ctx.reply('Background removal is temporarily unavailable.');}});
  register('stickerremovebg','Remove a sticker image background using remove.bg',async ctx=>commands.get('removebg').handler(ctx));
  register('toemoji','Create a circular emoji-style crop from a replied-to image',async ctx=>commands.get('circle').handler(ctx));
  register('tofigure','Create a WhatsApp figure sticker from a replied-to image',async ctx=>commands.get('stickermaker').handler(ctx));
  register('emojimix','Combine two emojis into a sticker using Twemoji artwork',async ctx=>{const raw=ctx.args.join('').replace(/[+&,]/g,'');const parts=raw.match(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*/gu)||[];if(parts.length<2)return ctx.reply(`Usage: ${runtime.prefix}emojimix 😀+🔥`);try{const sharp=(await import('sharp')).default;const fetchEmoji=async emoji=>{const code=[...emoji].map(ch=>ch.codePointAt(0).toString(16)).filter(code=>code!=='fe0f').join('-');const response=await fetch(`https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${code}.png`,{signal:AbortSignal.timeout(10_000)});if(!response.ok)throw new Error('Twemoji not found');return Buffer.from(await response.arrayBuffer());};const [left,right]=await Promise.all(parts.slice(0,2).map(fetchEmoji));const canvas=await sharp({create:{width:512,height:512,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:await sharp(left).resize(240,240).png().toBuffer(),left:8,top:136},{input:await sharp(right).resize(240,240).png().toBuffer(),left:264,top:136}]).webp({quality:82}).toBuffer();return sock.sendMessage(ctx.chat,{sticker:canvas},{quoted:ctx.msg});}catch{return ctx.reply('Could not create this emoji mix. Try two standard emojis.');}});

  register('stickerpack','Create, list or delete bot-side sticker collections',async ctx=>{const action=String(ctx.args[0]||'list').toLowerCase();const name=ctx.args.slice(1).join(' ').trim();if(action==='list'){const packs=await runtime.stickerPacks.list(50);return ctx.reply(packs.length?`STICKER COLLECTIONS\n${packs.map((p,i)=>`${i+1}. ${p.name} — ${p.author} — ${p.pack_id}`).join('\n')}`:'No sticker collections yet. Use .stickerpack create name.');}if(action==='create'){if(!name)return ctx.reply(`Usage: ${runtime.prefix}stickerpack create collection name`);try{const pack=await runtime.stickerPacks.create(name,process.env.OWNER_NAME||'THANXIEE DEV');return ctx.reply(`Bot-side sticker collection created: ${pack.name}\nID: ${pack.pack_id}`);}catch{return ctx.reply('Could not create the collection. Collection names must be unique for this paired account.');}}if(action==='delete'){if(!name)return ctx.reply(`Usage: ${runtime.prefix}stickerpack delete collection name`);const result=await runtime.stickerPacks.remove(name);if(!result)return ctx.reply('Sticker collection not found.');for(const item of result.items)await runtime.storage.remove(runtime.sessionId,[item.storage_path]).catch(()=>{});return ctx.reply(`Deleted ${result.pack.name} and ${result.items.length} stored stickers.`);}return ctx.reply(`Usage: ${runtime.prefix}stickerpack list | create name | delete name`);},{ownerOnly:true});
  register('addsticker','Add a replied-to image or sticker to a bot-side collection',async ctx=>{const [name,emoji='🙂']=ctx.args.join(' ').split('|').map(v=>v.trim());if(!name)return ctx.reply(`Usage: ${runtime.prefix}addsticker collection name | emoji (reply to an image/sticker)`);const media=await getMedia(ctx);if(!media)return ctx.reply('Reply to an image or sticker.');try{const sticker=media.kind==='sticker'?media.buffer:await createStickerBuffer(media.buffer);const hash=crypto.createHash('sha256').update(sticker).digest('hex');const path=`sticker-packs/${crypto.randomUUID()}.webp`;await runtime.storage.upload(runtime.sessionId,path,sticker,'image/webp',{upsert:false});try{const item=await runtime.stickerPacks.addItem(name,path,emoji||'🙂',hash);return ctx.reply(`Sticker saved to ${name}.\nItem ID: ${item.item_id}`);}catch(error){await runtime.storage.remove(runtime.sessionId,[path]).catch(()=>{});throw error;}}catch{return ctx.reply('Could not add this sticker. Check that the collection exists and Supabase Storage is available.');}},{ownerOnly:true});
  register('delsticker','Delete a sticker from a bot-side collection by index or item ID',async ctx=>{const [name,index]=ctx.args.join(' ').split('|').map(v=>v.trim());if(!name||!index)return ctx.reply(`Usage: ${runtime.prefix}delsticker collection name | index-or-id`);const result=await runtime.stickerPacks.removeItem(name,index);if(!result)return ctx.reply('Collection or sticker item not found.');await runtime.storage.remove(runtime.sessionId,[result.item.storage_path]).catch(()=>{});return ctx.reply(`Removed sticker from ${result.pack.name}.`);},{ownerOnly:true});
  register('renamepack','Rename a bot-side sticker collection',async ctx=>{const [oldName,newName]=ctx.args.join(' ').split('|').map(v=>v.trim());if(!oldName||!newName)return ctx.reply(`Usage: ${runtime.prefix}renamepack old name | new name`);try{const pack=await runtime.stickerPacks.rename(oldName,newName);return ctx.reply(pack?`Collection renamed to ${pack.name}.`:'Sticker collection not found.');}catch{return ctx.reply('Could not rename the collection. The new name may already exist.');}},{ownerOnly:true});
  register('packinfo','Show a bot-side sticker collection and its items',async ctx=>{const name=ctx.args.join(' ').trim();if(!name)return ctx.reply(`Usage: ${runtime.prefix}packinfo collection name`);const result=await runtime.stickerPacks.items(name,100);if(!result)return ctx.reply('Sticker collection not found.');return ctx.reply(`COLLECTION: ${result.pack.name}\nAuthor: ${result.pack.author}\nStickers: ${result.items.length}\n${result.items.map((item,i)=>`${i+1}. ${item.emoji} — ${item.item_id}`).join('\n')||'No stickers added yet.'}\nThese are private bot-side collections, not native WhatsApp sticker packs.`);});
  register('stickersearch','Search your private bot-side sticker collections',async ctx=>{const query=ctx.args.join(' ').trim();if(!query)return ctx.reply(`Usage: ${runtime.prefix}stickersearch collection name`);const packs=await runtime.stickerPacks.search(query,20);return ctx.reply(packs.length?`MATCHING COLLECTIONS\n${packs.map(p=>`${p.name} — ${p.pack_id}`).join('\n')}`:'No matching sticker collections found.');});

  register('groupavatar', 'Set the current group profile picture from a replied-to image', async ctx => { if (!ctx.isGroup) return ctx.reply('Use this command in a group.'); const media = await getMedia(ctx); if (!media) return ctx.reply('Reply to an image to set the group picture.'); try { const meta = await sock.groupMetadata(ctx.chat); const bot = meta.participants.find(p => [p.id,p.lid,p.phoneNumber].some(id => id && String(id).split('@')[0].split(':')[0] === String(sock.user?.id||'').split('@')[0].split(':')[0])); if (!(bot?.admin || bot?.isAdmin)) return ctx.reply('The bot must be a group admin to change the group picture.'); const sharp = (await import('sharp')).default; const buffer = await sharp(media.buffer).resize(640,640,{fit:'cover'}).jpeg({quality:85}).toBuffer(); await sock.updateProfilePicture(ctx.chat,buffer); return ctx.reply('Group picture updated.'); } catch { return ctx.reply('Could not update the group picture.'); } }, { groupOnly:true, adminOnly:true });
  register('autosticker', 'Automatically turn incoming images into WhatsApp stickers', async ctx => { const value=String(ctx.args[0]||'status').toLowerCase(); if(value==='status')return ctx.reply(`Auto-sticker: ${runtime.settings.autosticker?'ON':'OFF'}`); if(!['on','off'].includes(value))return ctx.reply(`Usage: ${runtime.prefix}autosticker on|off`); await runtime.setSetting?.('autosticker',value==='on'); return ctx.reply(`Auto-sticker ${value.toUpperCase()}.`); }, { ownerOnly:true });

  return { makeStickerFromMessage: runtime.makeStickerFromMessage };
}

module.exports = { installMediaCommands, unwrap };
