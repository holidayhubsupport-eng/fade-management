const dns = require('node:dns/promises');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { Transform } = require('node:stream');
const ipaddr = require('ipaddr.js');
const prism = require('prism-media');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  TextDisplayBuilder
} = require('discord.js');
const {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel
} = require('@discordjs/voice');

const allowedPorts = new Set([80, 443, 8000, 8001, 8080, 8443]);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const playlistContentTypes = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'audio/x-scpls',
  'application/xspf+xml'
]);
const maxRedirects = 5;
const maxStreamBytes = 512 * 1024 * 1024;
const connectTimeoutMs = 15_000;
const maxQueueSize = 25;
const volumeStep = 0.1;
const maxVolume = 2;
const sessions = new Map();
const guildLocks = new Map();

function parseAudioUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) {
    throw new Error('Provide a direct public HTTP(S) audio-stream URL.');
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('That is not a valid audio URL.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use a public HTTP(S) audio URL without embedded credentials.');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || /\.(?:localhost|local|internal)$/.test(hostname)) {
    throw new Error('That host cannot be used as an audio source.');
  }

  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (!allowedPorts.has(port)) {
    throw new Error('That URL uses an unsupported port. Use standard web or common radio ports.');
  }

  url.hash = '';
  return { url, hostname, port };
}

function isPublicAddress(address) {
  try {
    return ipaddr.process(address).range() === 'unicast';
  } catch {
    return false;
  }
}

async function resolvePublicAddress(hostname) {
  let records;
  const family = net.isIP(hostname);
  if (family) {
    records = [{ address: hostname, family }];
  } else {
    try {
      records = await dns.lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new Error('The audio host could not be resolved.');
    }
  }

  if (!records.length || records.some((record) => !isPublicAddress(record.address))) {
    throw new Error('Audio URLs must resolve only to public internet addresses.');
  }
  return records[0];
}

function openAudioStream(value, redirectCount = 0, previousProtocol = null) {
  return openAudioStreamInternal(value, redirectCount, previousProtocol);
}

async function openAudioStreamInternal(value, redirectCount, previousProtocol) {
  const { url, hostname, port } = parseAudioUrl(value);
  if (previousProtocol === 'https:' && url.protocol !== 'https:') {
    throw new Error('Secure audio URLs cannot redirect to an insecure connection.');
  }
  const address = await resolvePublicAddress(hostname);
  const transport = url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    let response;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const pinnedLookup = (_host, options, callback) => {
      if (options && options.all) {
        callback(null, [{ address: address.address, family: address.family }]);
      } else {
        callback(null, address.address, address.family);
      }
    };

    const request = transport.get({
      hostname,
      port,
      path: `${url.pathname}${url.search}`,
      servername: net.isIP(hostname) ? undefined : hostname,
      lookup: pinnedLookup,
      headers: {
        'User-Agent': 'FadeInteractiveMusic/1.0',
        Accept: 'audio/*, application/ogg, application/octet-stream;q=0.9'
      }
    }, (incomingResponse) => {
      response = incomingResponse;
      request.setTimeout(0);
      const status = response.statusCode || 0;
      if (redirectStatuses.has(status)) {
        const location = response.headers.location;
        response.resume();
        if (!location || redirectCount >= maxRedirects) {
          fail(new Error('The audio URL returned an unsupported redirect.'));
          return;
        }
        let nextUrl;
        try {
          nextUrl = new URL(location, url).toString();
        } catch {
          fail(new Error('The audio URL returned an invalid redirect.'));
          return;
        }
        void openAudioStream(nextUrl, redirectCount + 1, url.protocol).then(resolve, fail);
        return;
      }

      if (status !== 200 && status !== 206) {
        response.resume();
        fail(new Error(`The audio server returned HTTP ${status}.`));
        return;
      }

      const contentType = String(response.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (playlistContentTypes.has(contentType) ||
          (!contentType.startsWith('audio/') &&
            !['application/ogg', 'application/octet-stream', 'binary/octet-stream'].includes(contentType))) {
        response.resume();
        fail(new Error('That URL does not serve a supported direct audio stream.'));
        return;
      }

      const contentLength = Number(response.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > maxStreamBytes) {
        response.resume();
        fail(new Error('The audio file is larger than the 512 MB limit.'));
        return;
      }

      let totalBytes = 0;
      const stream = new Transform({
        transform(chunk, encoding, callback) {
          totalBytes += chunk.length;
          if (totalBytes > maxStreamBytes) {
            callback(new Error('The audio stream exceeded the 512 MB limit.'));
            response.destroy();
            return;
          }
          callback(null, chunk);
        }
      });
      response.on('error', (error) => stream.destroy(error));
      response.once('aborted', () => stream.destroy(new Error('The audio connection was interrupted.')));
      stream.once('error', () => response.destroy());
      response.pipe(stream);
      settled = true;
      resolve({
        stream,
        dispose() {
          stream.destroy();
          response.destroy();
        }
      });
    });

    request.setTimeout(connectTimeoutMs, () => {
      request.destroy(new Error('The audio server timed out.'));
    });
    request.once('error', (error) => {
      if (!settled) {
        fail(error);
      } else if (response && !response.destroyed) {
        response.destroy(error);
      }
    });
  });
}

function titleFromUrl(value) {
  const url = new URL(value);
  let title = '';
  try {
    title = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
  } catch {
    title = '';
  }
  title = title.replace(/\.(?:mp3|aac|ogg|opus|wav|flac|m4a|mp4)$/i, '');
  if (!title || title.toLowerCase() === 'stream') title = url.hostname;
  return title.replace(/[\r\n]/g, ' ').slice(0, 100);
}

function escapeMarkdown(value) {
  return value.replace(/([\\_*~|`])/g, '\\$1');
}

function buildPanelPayload(session, stopped = false) {
  const state = session.player.state.status;
  const canToggle = state === AudioPlayerStatus.Playing || state === AudioPlayerStatus.Paused;
  const status = stopped
    ? 'Stopped'
    : state === AudioPlayerStatus.Playing
      ? 'Playing'
      : state === AudioPlayerStatus.Paused
        ? 'Paused'
        : session.status;
  const current = session.current
    ? `**Now playing:** ${escapeMarkdown(session.current.title)}`
    : '**Now playing:** Nothing';
  const queue = session.queue.length
    ? session.queue.slice(0, 5).map((track, index) =>
      `${index + 1}. ${escapeMarkdown(track.title)}`
    ).join('\n')
    : 'Nothing queued';
  const controlsDisabled = stopped;
  const container = new ContainerBuilder()
    .setAccentColor(0x5865F2)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## Music Player\n' +
        `${current}\n` +
        `**Status:** ${status} · **Volume:** ${Math.round(session.volume * 100)}%\n\n` +
        `**Up next (${session.queue.length}):**\n${queue}`
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('music:toggle')
          .setLabel(state === AudioPlayerStatus.Paused ? 'Resume' : 'Pause')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(controlsDisabled || !canToggle),
        new ButtonBuilder()
          .setCustomId('music:skip')
          .setLabel('Skip')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(controlsDisabled || (!session.current && !session.queue.length)),
        new ButtonBuilder()
          .setCustomId('music:stop')
          .setLabel('Stop')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(controlsDisabled)
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('music:shuffle')
          .setLabel('Shuffle')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(controlsDisabled || session.queue.length < 2),
        new ButtonBuilder()
          .setCustomId('music:volume:down')
          .setLabel('Volume -')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(controlsDisabled),
        new ButtonBuilder()
          .setCustomId('music:volume:up')
          .setLabel('Volume +')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(controlsDisabled)
      )
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] }
  };
}

async function updatePanel(session, stopped = false) {
  if (!session.panelMessage) return;
  await session.panelMessage.edit(buildPanelPayload(session, stopped));
}

function refreshPanel(session, stopped = false) {
  void updatePanel(session, stopped).catch((error) => {
    console.error(`[Music] Could not update control panel ${session.panelMessage?.id || ''}:`, error.message);
  });
}

function disposeCurrentPipeline(session) {
  if (session.source) {
    session.source.stream.removeListener('error', session.sourceErrorHandler);
    session.source.dispose();
    session.source = null;
  }
  if (session.ffmpeg) {
    session.ffmpeg.removeListener('error', session.ffmpegErrorHandler);
    session.ffmpeg.destroy();
    session.ffmpeg = null;
  }
  session.resource = null;
  session.sourceErrorHandler = null;
  session.ffmpegErrorHandler = null;
}

async function failCurrentTrack(session, track, error) {
  if (session.stopped || session.current !== track) return;
  console.error(`[Music] Could not play "${track.title}":`, error.message);
  session.status = 'Could not play that stream; skipping it.';
  session.suppressIdle = true;
  session.current = null;
  disposeCurrentPipeline(session);
  session.player.stop(true);
  session.suppressIdle = false;
  await updatePanel(session).catch((panelError) => {
    console.error('[Music] Could not update the panel after a playback error:', panelError.message);
  });
  if (!session.starting && session.queue.length) void advanceQueue(session);
}

async function advanceQueue(session) {
  if (session.stopped || session.current || session.starting) return;
  const track = session.queue.shift();
  if (!track) {
    session.status = 'Idle';
    refreshPanel(session);
    return;
  }

  session.current = track;
  session.status = 'Loading';
  session.starting = true;
  refreshPanel(session);

  try {
    const source = await openAudioStream(track.url);
    if (session.stopped || session.current !== track) {
      source.dispose();
      return;
    }

    const ffmpeg = new prism.FFmpeg({
      args: [
        '-nostdin',
        '-hide_banner',
        '-loglevel', 'error',
        '-protocol_whitelist', 'pipe',
        '-i', 'pipe:0',
        '-vn',
        '-c:a', 'pcm_s16le',
        '-f', 's16le',
        '-ar', '48000',
        '-ac', '2'
      ]
    });
    session.source = source;
    session.ffmpeg = ffmpeg;
    session.sourceErrorHandler = (error) => ffmpeg.destroy(error);
    session.ffmpegErrorHandler = (error) => {
      void failCurrentTrack(session, track, error);
    };
    source.stream.once('error', session.sourceErrorHandler);
    ffmpeg.once('error', session.ffmpegErrorHandler);
    source.stream.pipe(ffmpeg);

    const resource = createAudioResource(ffmpeg, {
      inputType: StreamType.Raw,
      inlineVolume: true
    });
    resource.volume.setVolume(session.volume);
    session.resource = resource;
    session.status = 'Playing';
    session.player.play(resource);
    refreshPanel(session);
  } catch (error) {
    await failCurrentTrack(session, track, error);
  } finally {
    session.starting = false;
    if (!session.stopped && !session.current && session.queue.length) {
      void advanceQueue(session);
    }
  }
}

async function stopSession(session, status = 'Stopped') {
  if (session.stopped) return;
  session.stopped = true;
  session.status = status;
  session.current = null;
  session.queue.length = 0;
  disposeCurrentPipeline(session);
  session.player.stop(true);
  sessions.delete(session.guildId);
  await updatePanel(session, true).catch((error) => {
    console.error('[Music] Could not disable the stopped control panel:', error.message);
  });
  if (session.disconnectTimer) clearTimeout(session.disconnectTimer);
  session.connection.destroy();
}

function skipTrack(session) {
  if (!session.current && !session.queue.length) {
    throw new Error('There is no track to skip.');
  }
  if (session.current) {
    session.current = null;
    disposeCurrentPipeline(session);
    session.suppressIdle = true;
    session.player.stop(true);
    session.suppressIdle = false;
  }
  session.status = 'Skipping track';
  if (!session.starting) void advanceQueue(session);
  refreshPanel(session);
}

function shuffleQueue(session) {
  if (session.queue.length < 2) {
    throw new Error('Add at least two queued tracks before shuffling.');
  }
  for (let index = session.queue.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [session.queue[index], session.queue[randomIndex]] =
      [session.queue[randomIndex], session.queue[index]];
  }
  refreshPanel(session);
}

async function withGuildLock(guildId, operation) {
  const previous = guildLocks.get(guildId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  guildLocks.set(guildId, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (guildLocks.get(guildId) === current) guildLocks.delete(guildId);
  }
}

function createSession(guild, voiceChannel, textChannel) {
  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true
  });
  const player = createAudioPlayer({
    behaviors: { noSubscriber: NoSubscriberBehavior.Pause }
  });
  const session = {
    guildId: guild.id,
    guild,
    voiceChannelId: voiceChannel.id,
    textChannelId: textChannel.id,
    connection,
    player,
    panelMessage: null,
    queue: [],
    current: null,
    resource: null,
    source: null,
    ffmpeg: null,
    sourceErrorHandler: null,
    ffmpegErrorHandler: null,
    volume: 1,
    status: 'Idle',
    starting: false,
    stopped: false,
    suppressIdle: false,
    disconnectTimer: null
  };

  connection.subscribe(player);
  player.on(AudioPlayerStatus.Idle, () => {
    if (session.stopped || session.suppressIdle || !session.current) return;
    session.current = null;
    session.status = 'Track finished';
    disposeCurrentPipeline(session);
    void advanceQueue(session);
  });
  player.on('error', (error) => {
    if (session.current) void failCurrentTrack(session, session.current, error);
  });
  connection.on('error', (error) => {
    console.error(`[Music] Voice connection error in guild ${session.guildId}:`, error.message);
  });
  connection.on(VoiceConnectionStatus.Disconnected, () => {
    if (session.stopped || session.disconnectTimer) return;
    session.disconnectTimer = setTimeout(() => {
      session.disconnectTimer = null;
      if (connection.state.status === VoiceConnectionStatus.Disconnected) {
        void stopSession(session, 'Voice connection lost');
      }
    }, 5_000);
    session.disconnectTimer.unref();
  });
  connection.on(VoiceConnectionStatus.Ready, () => {
    if (session.disconnectTimer) {
      clearTimeout(session.disconnectTimer);
      session.disconnectTimer = null;
    }
  });
  return session;
}

async function handlePlay(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    throw new Error('/play can only be used in a server.');
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const rawUrl = interaction.options.getString('url', true);
  const { url, hostname } = parseAudioUrl(rawUrl);
  await resolvePublicAddress(hostname);

  const member = await interaction.guild.members.fetch({
    user: interaction.user.id,
    force: true
  });
  const voiceChannel = member.voice.channel;
  if (!voiceChannel || voiceChannel.type !== ChannelType.GuildVoice) {
    throw new Error('Join a standard voice channel before using /play.');
  }

  const botMember = await interaction.guild.members.fetch(interaction.client.user.id);
  const voicePermissions = voiceChannel.permissionsFor(botMember);
  if (!voicePermissions?.has(PermissionFlagsBits.Connect) ||
      !voicePermissions.has(PermissionFlagsBits.Speak)) {
    throw new Error('I need Connect and Speak permissions in your voice channel.');
  }

  const textChannel = interaction.channel;
  if (!textChannel?.isTextBased() || !textChannel.send) {
    throw new Error('Run /play in a text channel where I can post the control panel.');
  }

  const track = {
    id: `${Date.now()}-${interaction.user.id}`,
    url: url.toString(),
    title: titleFromUrl(url.toString()),
    requester: interaction.user.globalName || interaction.user.username
  };

  const session = await withGuildLock(interaction.guildId, async () => {
    let activeSession = sessions.get(interaction.guildId);
    if (activeSession && activeSession.voiceChannelId !== voiceChannel.id) {
      throw new Error('Music is already playing in another voice channel in this server.');
    }

    if (!activeSession) {
      activeSession = createSession(interaction.guild, voiceChannel, textChannel);
      try {
        await entersState(activeSession.connection, VoiceConnectionStatus.Ready, 20_000);
        activeSession.panelMessage = await textChannel.send(buildPanelPayload(activeSession));
        sessions.set(interaction.guildId, activeSession);
      } catch (error) {
        activeSession.stopped = true;
        activeSession.connection.destroy();
        throw new Error('I could not join voice or post the music control panel. Check my channel permissions.');
      }
    }

    if (activeSession.queue.length >= maxQueueSize) {
      throw new Error(`The music queue is full (${maxQueueSize} tracks maximum).`);
    }
    activeSession.queue.push(track);
    if (!activeSession.current) void advanceQueue(activeSession);
    refreshPanel(activeSession);
    return activeSession;
  });

  const panelUrl = `https://discord.com/channels/${interaction.guildId}/${session.textChannelId}/${session.panelMessage.id}`;
  return interaction.editReply({
    content: `Added **${escapeMarkdown(track.title)}** to the queue. Use the [music control panel](${panelUrl}) to control playback.`
  });
}

async function getControllableSession(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    throw new Error('Music controls can only be used in a server.');
  }
  const session = sessions.get(interaction.guildId);
  if (!session || session.stopped) {
    throw new Error('There is no active music session.');
  }
  const member = await interaction.guild.members.fetch({
    user: interaction.user.id,
    force: true
  });
  if (member.voice.channelId !== session.voiceChannelId) {
    throw new Error('Join the bot’s voice channel to control playback.');
  }
  return session;
}

async function handleInteraction(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const session = await getControllableSession(interaction);

  const result = await withGuildLock(interaction.guildId, async () => {
    if (sessions.get(interaction.guildId) !== session || session.stopped) {
      throw new Error('This music session has ended.');
    }

    switch (interaction.customId) {
      case 'music:toggle':
        if (session.player.state.status === AudioPlayerStatus.Playing) {
          session.player.pause();
          session.status = 'Paused';
        } else if (session.player.state.status === AudioPlayerStatus.Paused) {
          session.player.unpause();
          session.status = 'Playing';
        } else {
          throw new Error('There is no track to pause or resume.');
        }
        refreshPanel(session);
        return session.status === 'Paused' ? 'Playback paused.' : 'Playback resumed.';
      case 'music:skip':
        skipTrack(session);
        return 'Skipped to the next track.';
      case 'music:shuffle':
        shuffleQueue(session);
        return `Shuffled ${session.queue.length} queued tracks.`;
      case 'music:stop':
        await stopSession(session);
        return 'Playback stopped.';
      case 'music:volume:down':
      case 'music:volume:up': {
        const direction = interaction.customId.endsWith('up') ? 1 : -1;
        session.volume = Math.max(0, Math.min(
          maxVolume,
          Math.round((session.volume + direction * volumeStep) * 10) / 10
        ));
        if (session.resource?.volume) session.resource.volume.setVolume(session.volume);
        refreshPanel(session);
        return `Volume set to ${Math.round(session.volume * 100)}%.`;
      }
      default:
        throw new Error('That music control is not available.');
    }
  });

  return interaction.editReply({ content: result });
}

async function handleCommand(interaction) {
  if (interaction.commandName === 'play') return handlePlay(interaction);
  if (!['skip', 'stop', 'shuffle'].includes(interaction.commandName)) {
    throw new Error('That music command is not available.');
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const session = await getControllableSession(interaction);
  const result = await withGuildLock(interaction.guildId, async () => {
    if (sessions.get(interaction.guildId) !== session || session.stopped) {
      throw new Error('This music session has ended.');
    }
    switch (interaction.commandName) {
      case 'skip':
        skipTrack(session);
        return 'Skipped to the next track.';
      case 'stop':
        await stopSession(session);
        return 'Playback stopped and the queue was cleared.';
      case 'shuffle':
        shuffleQueue(session);
        return `Shuffled ${session.queue.length} queued tracks.`;
      default:
        throw new Error('That music command is not available.');
    }
  });
  return interaction.editReply({ content: result });
}

function handlesInteraction(interaction) {
  return interaction.isButton() && interaction.customId.startsWith('music:');
}

function handlesCommand(interaction) {
  return interaction.isChatInputCommand() &&
    ['play', 'skip', 'stop', 'shuffle'].includes(interaction.commandName);
}

function startMusic() {
  return () => {
    for (const session of sessions.values()) {
      session.stopped = true;
      session.current = null;
      session.queue.length = 0;
      disposeCurrentPipeline(session);
      session.player.stop(true);
      if (session.disconnectTimer) clearTimeout(session.disconnectTimer);
      session.connection.destroy();
    }
    sessions.clear();
  };
}

module.exports = {
  buildPanelPayload,
  handlesCommand,
  handlesInteraction,
  handleCommand,
  handleInteraction,
  handlePlay,
  openAudioStream,
  parseAudioUrl,
  startMusic
};
