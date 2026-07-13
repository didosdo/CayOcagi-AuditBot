require("dotenv").config();

const fs = require("fs");
const path = require("path");

const {
  ActivityType,
  AuditLogEvent,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require("discord.js");

if (!process.env.TOKEN) {
  console.error("HATA: .env dosyasında TOKEN bulunamadı.");
  process.exit(1);
}

const CONFIG_PATH = path.join(__dirname, "audit-config.json");
const voiceAuditUsage = new Map();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
  partials: [
    Partials.Channel,
    Partials.GuildMember,
    Partials.Message,
    Partials.User,
  ],
});

const auditSetupCommand = new SlashCommandBuilder()
  .setName("audit-kur")
  .setDescription(
    "Audit Bot log kategorisini ve kanallarını oluşturur.",
  )
  .setDefaultMemberPermissions(
    PermissionFlagsBits.Administrator,
  );

const LOG_CHANNELS = [
  {
    key: "channelLog",
    name: "audit-kanal",
    topic:
      "Kanal oluşturma, silme ve düzenleme kayıtları.",
  },
  {
    key: "roleLog",
    name: "audit-rol",
    topic:
      "Rol oluşturma, silme ve düzenleme kayıtları.",
  },
  {
    key: "memberRoleLog",
    name: "audit-uye-rol",
    topic:
      "Üyelere rol verilmesi ve üyelerden rol alınması kayıtları.",
  },
  {
    key: "messageLog",
    name: "audit-mesaj",
    topic:
      "Mesaj silme ve mesaj düzenleme kayıtları.",
  },
  {
    key: "voiceLog",
    name: "audit-ses",
    topic:
      "Ses kanalına giriş, çıkış ve taşıma kayıtları.",
  },
  {
    key: "userLog",
    name: "audit-kullanici",
    topic:
      "Kullanıcı adı ve sunucu takma adı değişiklikleri.",
  },
  {
    key: "moderationLog",
    name: "audit-moderasyon",
    topic:
      "Ban, unban ve kick işlemlerinin kayıtları.",
  },
  {
    key: "serverLog",
    name: "audit-sunucu",
    topic:
      "Sunucu ayarlarında yapılan değişikliklerin kayıtları.",
  },
];

function wait(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function truncate(
  text,
  maximumLength = 1024,
) {
  const value = String(
    text ?? "Bilinmiyor",
  );

  if (
    value.length <= maximumLength
  ) {
    return value;
  }

  return (
    `${value.slice(
      0,
      maximumLength - 3,
    )}...`
  );
}

function yesOrNo(value) {
  return value
    ? "Evet"
    : "Hayır";
}

function formatDiscordTime(
  timestamp,
) {
  if (!timestamp) {
    return "Bilinmiyor";
  }

  const unix = Math.floor(
    timestamp / 1000,
  );

  return (
    `<t:${unix}:F> ` +
    `(<t:${unix}:R>)`
  );
}

function formatUser(
  user,
  fallbackId = null,
) {
  if (!user) {
    return fallbackId
      ? `Kullanıcı bilgisi alınamadı (${fallbackId})`
      : "Kullanıcı bilgisi alınamadı.";
  }

  return (
    `${user.tag} ` +
    `(${user.id})`
  );
}

function formatExecutor(
  entry,
  fallback =
    "Bulunamadı / Discord sistemi",
) {
  if (!entry?.executor) {
    return fallback;
  }

  return (
    `${entry.executor.tag} ` +
    `(${entry.executor.id})`
  );
}

function formatReason(entry) {
  return entry?.reason
    ? truncate(entry.reason)
    : "Sebep belirtilmemiş.";
}

function loadAuditConfig(
  guildId,
) {
  try {
    if (
      !fs.existsSync(CONFIG_PATH)
    ) {
      return null;
    }

    const config = JSON.parse(
      fs.readFileSync(
        CONFIG_PATH,
        "utf8",
      ),
    );

    return config.guildId ===
      guildId
      ? config
      : null;
  } catch (error) {
    console.error(
      "Audit ayar dosyası okunamadı:",
      error,
    );

    return null;
  }
}

async function sendAuditLog(
  guild,
  logKey,
  embed,
) {
  try {
    const channelId =
      loadAuditConfig(guild.id)
        ?.channels?.[logKey];

    if (!channelId) {
      console.error(
        `${logKey} için log kanalı ayarı bulunamadı.`,
      );

      return;
    }

    const logChannel =
      guild.channels.cache.get(
        channelId,
      ) ??
      (await guild.channels
        .fetch(channelId)
        .catch(() => null));

    if (
      !logChannel?.isTextBased()
    ) {
      console.error(
        `${logKey} log kanalı bulunamadı veya yazı kanalı değil.`,
      );

      return;
    }

    await logChannel.send({
      embeds: [embed],
    });
  } catch (error) {
    console.error(
      `${logKey} logu gönderilemedi:`,
      error,
    );
  }
}

async function findAuditEntry(
  guild,
  auditType,
  targetId,
  {
    maxAge = 30000,
    limit = 10,
    delays = [
      450,
      800,
      1200,
    ],
    matcher = null,
  } = {},
) {
  for (
    const delay of delays
  ) {
    try {
      await wait(delay);

      const logs =
        await guild.fetchAuditLogs({
          type: auditType,
          limit,
        });

      const now = Date.now();

      const entry =
        logs.entries.find(
          (item) => {
            const targetMatches =
              targetId
                ? item.targetId ===
                  targetId
                : true;

            const recent =
              now -
                item.createdTimestamp <
              maxAge;

            const extraMatches =
              matcher
                ? matcher(item)
                : true;

            return (
              targetMatches &&
              recent &&
              extraMatches
            );
          },
        );

      if (entry) {
        return entry;
      }
    } catch (error) {
      console.error(
        `${auditType} audit kaydı alınırken hata oluştu:`,
        error,
      );
    }
  }

  return null;
}

/*
 * KANAL YARDIMCI FONKSİYONLARI
 */

function getChannelTypeName(
  type,
) {
  const names = {
    [ChannelType.GuildText]:
      "Yazı kanalı",

    [ChannelType.GuildVoice]:
      "Ses kanalı",

    [ChannelType.GuildCategory]:
      "Kategori",

    [ChannelType.GuildAnnouncement]:
      "Duyuru kanalı",

    [ChannelType.GuildStageVoice]:
      "Sahne kanalı",

    [ChannelType.GuildForum]:
      "Forum kanalı",

    [ChannelType.GuildMedia]:
      "Medya kanalı",

    [ChannelType.PublicThread]:
      "Herkese açık başlık",

    [ChannelType.PrivateThread]:
      "Özel başlık",

    [ChannelType.AnnouncementThread]:
      "Duyuru başlığı",
  };

  return (
    names[type] ??
    `Bilinmeyen (${type})`
  );
}

function getChannelCategory(
  channel,
) {
  if (
    channel.type ===
    ChannelType.GuildCategory
  ) {
    return (
      "Bu kanal bir kategoridir."
    );
  }

  return channel.parent
    ? `${channel.parent.name} (${channel.parent.id})`
    : "Kategori yok";
}

function getChannelTopic(
  channel,
) {
  if (!("topic" in channel)) {
    return (
      "Bu kanal türünde konu bulunmaz."
    );
  }

  return (
    channel.topic ||
    "Konu ayarlanmamış."
  );
}

function getPermissionSignature(
  channel,
) {
  if (
    !channel
      .permissionOverwrites
      ?.cache
  ) {
    return "";
  }

  return [
    ...channel
      .permissionOverwrites
      .cache.values(),
  ]
    .map((overwrite) => {
      return [
        overwrite.id,
        overwrite.type,
        overwrite.allow
          .bitfield
          .toString(),
        overwrite.deny
          .bitfield
          .toString(),
      ].join(":");
    })
    .sort()
    .join("|");
}

function collectChannelChanges(
  oldChannel,
  newChannel,
) {
  const changes = [];

  if (
    oldChannel.name !==
    newChannel.name
  ) {
    changes.push(
      `**Kanal adı**\n` +
      `Önce: ${oldChannel.name}\n` +
      `Sonra: ${newChannel.name}`,
    );
  }

  if (
    oldChannel.parentId !==
    newChannel.parentId
  ) {
    changes.push(
      `**Kategori**\n` +
      `Önce: ${
        oldChannel.parent?.name ||
        "Kategori yok"
      }\n` +
      `Sonra: ${
        newChannel.parent?.name ||
        "Kategori yok"
      }`,
    );
  }

  if (
    "topic" in oldChannel &&
    "topic" in newChannel &&
    oldChannel.topic !==
      newChannel.topic
  ) {
    changes.push(
      `**Kanal konusu**\n` +
      `Önce: ${
        oldChannel.topic ||
        "Konu yok"
      }\n` +
      `Sonra: ${
        newChannel.topic ||
        "Konu yok"
      }`,
    );
  }

  if (
    "nsfw" in oldChannel &&
    "nsfw" in newChannel &&
    oldChannel.nsfw !==
      newChannel.nsfw
  ) {
    changes.push(
      `**Yaş sınırı**\n` +
      `Önce: ${
        oldChannel.nsfw
          ? "Açık"
          : "Kapalı"
      }\n` +
      `Sonra: ${
        newChannel.nsfw
          ? "Açık"
          : "Kapalı"
      }`,
    );
  }

  if (
    "rateLimitPerUser" in
      oldChannel &&
    "rateLimitPerUser" in
      newChannel &&
    oldChannel.rateLimitPerUser !==
      newChannel.rateLimitPerUser
  ) {
    changes.push(
      `**Yavaş mod**\n` +
      `Önce: ${
        oldChannel.rateLimitPerUser
          ? `${oldChannel.rateLimitPerUser} saniye`
          : "Kapalı"
      }\n` +
      `Sonra: ${
        newChannel.rateLimitPerUser
          ? `${newChannel.rateLimitPerUser} saniye`
          : "Kapalı"
      }`,
    );
  }

  if (
    "bitrate" in oldChannel &&
    "bitrate" in newChannel &&
    oldChannel.bitrate !==
      newChannel.bitrate
  ) {
    changes.push(
      `**Ses kalitesi**\n` +
      `Önce: ${Math.round(
        oldChannel.bitrate /
          1000,
      )} kbps\n` +
      `Sonra: ${Math.round(
        newChannel.bitrate /
          1000,
      )} kbps`,
    );
  }

  if (
    "userLimit" in oldChannel &&
    "userLimit" in newChannel &&
    oldChannel.userLimit !==
      newChannel.userLimit
  ) {
    changes.push(
      `**Kullanıcı sınırı**\n` +
      `Önce: ${
        oldChannel.userLimit ||
        "Sınırsız"
      }\n` +
      `Sonra: ${
        newChannel.userLimit ||
        "Sınırsız"
      }`,
    );
  }

  if (
    getPermissionSignature(
      oldChannel,
    ) !==
    getPermissionSignature(
      newChannel,
    )
  ) {
    changes.push(
      "**Kanal izinleri**\n" +
      "Kanalın rol veya kullanıcı izinleri değiştirildi.",
    );
  }

  return changes;
}

/*
 * ROL YARDIMCI FONKSİYONLARI
 */

function formatRole(role) {
  return (
    `@${role.name} ` +
    `(${role.id})`
  );
}

function formatRoleColor(role) {
  return role.color === 0
    ? "Varsayılan renk"
    : role.hexColor;
}

function formatRolePermissions(
  role,
) {
  const permissions =
    role.permissions.toArray();

  if (!permissions.length) {
    return (
      "Rolün özel bir yetkisi bulunmuyor."
    );
  }

  return truncate(
    permissions.join(", "),
  );
}

function collectRoleChanges(
  oldRole,
  newRole,
) {
  const changes = [];

  /*
   * Rol sırası değişiklikleri
   * özellikle loglanmaz.
   */

  if (
    oldRole.name !==
    newRole.name
  ) {
    changes.push(
      `**Rol adı**\n` +
      `Önce: @${oldRole.name}\n` +
      `Sonra: @${newRole.name}`,
    );
  }

  if (
    oldRole.color !==
    newRole.color
  ) {
    changes.push(
      `**Rol rengi**\n` +
      `Önce: ${formatRoleColor(
        oldRole,
      )}\n` +
      `Sonra: ${formatRoleColor(
        newRole,
      )}`,
    );
  }

  if (
    oldRole.hoist !==
    newRole.hoist
  ) {
    changes.push(
      `**Üyeleri ayrı göster**\n` +
      `Önce: ${yesOrNo(
        oldRole.hoist,
      )}\n` +
      `Sonra: ${yesOrNo(
        newRole.hoist,
      )}`,
    );
  }

  if (
    oldRole.mentionable !==
    newRole.mentionable
  ) {
    changes.push(
      `**Rolün etiketlenebilmesi**\n` +
      `Önce: ${yesOrNo(
        oldRole.mentionable,
      )}\n` +
      `Sonra: ${yesOrNo(
        newRole.mentionable,
      )}`,
    );
  }

  if (
    oldRole.permissions.bitfield !==
    newRole.permissions.bitfield
  ) {
    changes.push(
      `**Rol yetkileri değiştirildi**\n\n` +
      `Önce:\n${formatRolePermissions(
        oldRole,
      )}\n\n` +
      `Sonra:\n${formatRolePermissions(
        newRole,
      )}`,
    );
  }

  return changes;
}

/*
 * MESAJ YARDIMCI FONKSİYONLARI
 */

function formatMessageChannel(
  message,
) {
  const channel =
    message.channel;

  if (!channel) {
    return (
      "Kanal bilgisi alınamadı " +
      `(${
        message.channelId ??
        "ID yok"
      })`
    );
  }

  return (
    `${channel} — ` +
    `#${channel.name} ` +
    `(${channel.id})`
  );
}

function formatMessageContent(
  message,
) {
  const content =
    message.content?.trim();

  if (content) {
    return truncate(content);
  }

  if (message.partial) {
    return (
      "Mesaj önbellekte olmadığı için metin içeriği alınamadı."
    );
  }

  if (
    message.attachments?.size
  ) {
    return (
      "Mesajda yazılı içerik bulunmuyor; yalnızca dosya veya görsel bulunuyor."
    );
  }

  return (
    "Mesajda yazılı içerik bulunmuyor."
  );
}

function formatAttachments(
  message,
) {
  if (
    !message.attachments?.size
  ) {
    return (
      "Dosya veya görsel yok."
    );
  }

  return truncate(
    message.attachments
      .map((attachment) => {
        return (
          `• ${
            attachment.name ||
            "İsimsiz dosya"
          }\n` +
          `${attachment.url}`
        );
      })
      .join("\n"),
  );
}

function getAttachmentSignature(
  message,
) {
  if (
    !message.attachments?.size
  ) {
    return "";
  }

  return message.attachments
    .map((attachment) => {
      return (
        `${attachment.id}:` +
        `${attachment.name}:` +
        `${attachment.url}`
      );
    })
    .sort()
    .join("|");
}

async function findMessageDeleteAuditEntry(
  guild,
  authorId,
  channelId,
) {
  if (!authorId) {
    return null;
  }

  return findAuditEntry(
    guild,
    AuditLogEvent.MessageDelete,
    authorId,
    {
      maxAge: 7000,

      matcher: (entry) => {
        const auditChannelId =
          entry.extra?.channel?.id ??
          entry.extra?.channelId ??
          null;

        return (
          !auditChannelId ||
          auditChannelId ===
            channelId
        );
      },
    },
  );
}

async function findBulkMessageDeleteAuditEntry(
  guild,
  channelId,
) {
  return findAuditEntry(
    guild,
    AuditLogEvent
      .MessageBulkDelete,
    null,
    {
      maxAge: 10000,
      limit: 6,

      matcher: (entry) => {
        const auditChannelId =
          entry.extra?.channel?.id ??
          entry.extra?.channelId ??
          null;

        return (
          !auditChannelId ||
          auditChannelId ===
            channelId
        );
      },
    },
  );
}

/*
 * SES YARDIMCI FONKSİYONLARI
 */

function formatVoiceChannel(
  channel,
) {
  if (!channel) {
    return (
      "Ses kanalı bulunamadı."
    );
  }

  return (
    `${channel} — ` +
    `${channel.name} ` +
    `(${channel.id})`
  );
}

function cleanVoiceAuditUsage() {
  const now = Date.now();

  for (
    const [
      entryId,
      record,
    ] of voiceAuditUsage.entries()
  ) {
    if (
      now - record.updatedAt >
      30000
    ) {
      voiceAuditUsage.delete(
        entryId,
      );
    }
  }
}

function consumeVoiceAuditEntry(
  entry,
) {
  cleanVoiceAuditUsage();

  const maximumUses = Math.max(
    Number(
      entry?.extra?.count ??
      1,
    ),
    1,
  );

  const record =
    voiceAuditUsage.get(
      entry.id,
    ) ?? {
      used: 0,
      updatedAt: Date.now(),
    };

  if (
    record.used >= maximumUses
  ) {
    return false;
  }

  record.used += 1;
  record.updatedAt =
    Date.now();

  voiceAuditUsage.set(
    entry.id,
    record,
  );

  return true;
}

async function findVoiceAuditEntry(
  guild,
  auditType,
  destinationChannelId = null,
) {
  for (
    const delay of [
      350,
      700,
      1100,
    ]
  ) {
    try {
      await wait(delay);

      const logs =
        await guild.fetchAuditLogs({
          type: auditType,
          limit: 8,
        });

      const now = Date.now();

      const candidates =
        logs.entries.filter(
          (entry) => {
            if (
              !entry.executor ||
              now -
                entry
                  .createdTimestamp >=
                6500
            ) {
              return false;
            }

            if (
              auditType ===
                AuditLogEvent
                  .MemberMove &&
              destinationChannelId
            ) {
              const channelId =
                entry.extra
                  ?.channel?.id ??
                entry.extra
                  ?.channelId ??
                entry.extra
                  ?.channel_id ??
                null;

              return (
                !channelId ||
                channelId ===
                  destinationChannelId
              );
            }

            return true;
          },
        );

      for (
        const entry of
        candidates.values()
      ) {
        if (
          consumeVoiceAuditEntry(
            entry,
          )
        ) {
          return entry;
        }
      }
    } catch (error) {
      console.error(
        "Ses işlemi audit kaydı alınamadı:",
        error,
      );
    }
  }

  return null;
}

/*
 * SUNUCU AYARI YARDIMCI FONKSİYONLARI
 */

function formatGuildChannel(
  guild,
  channelId,
) {
  if (!channelId) {
    return "Ayarlanmamış";
  }

  const channel =
    guild.channels.cache.get(
      channelId,
    );

  if (!channel) {
    return (
      `Kanal ID: ${channelId}`
    );
  }

  return (
    `${channel} — ` +
    `${channel.name} ` +
    `(${channel.id})`
  );
}

function formatVerificationLevel(
  level,
) {
  const names = {
    0: "Yok",
    1: "Düşük",
    2: "Orta",
    3: "Yüksek",
    4: "En yüksek",
  };

  return (
    names[level] ??
    `Bilinmeyen (${level})`
  );
}

function formatExplicitContentFilter(
  level,
) {
  const names = {
    0: "Tarama kapalı",

    1:
      "Rolü olmayan üyeleri tara",

    2:
      "Tüm üyeleri tara",
  };

  return (
    names[level] ??
    `Bilinmeyen (${level})`
  );
}

function formatDefaultNotifications(
  level,
) {
  const names = {
    0: "Tüm mesajlar",

    1:
      "Yalnızca bahsetmeler",
  };

  return (
    names[level] ??
    `Bilinmeyen (${level})`
  );
}

function formatNsfwLevel(
  level,
) {
  const names = {
    0: "Varsayılan",
    1: "Açık içerik",
    2: "Güvenli",
    3: "Yaş sınırlı",
  };

  return (
    names[level] ??
    `Bilinmeyen (${level})`
  );
}

function formatMfaLevel(level) {
  return Number(level) === 1
    ? "Yetkili işlemleri için 2FA gerekli"
    : "2FA zorunluluğu kapalı";
}

function collectGuildChanges(
  oldGuild,
  newGuild,
) {
  const changes = [];

  if (
    oldGuild.name !==
    newGuild.name
  ) {
    changes.push(
      `**Sunucu adı**\n` +
      `Önce: ${oldGuild.name}\n` +
      `Sonra: ${newGuild.name}`,
    );
  }

  if (
    oldGuild.description !==
    newGuild.description
  ) {
    changes.push(
      `**Sunucu açıklaması**\n` +
      `Önce: ${
        oldGuild.description ||
        "Açıklama yok"
      }\n` +
      `Sonra: ${
        newGuild.description ||
        "Açıklama yok"
      }`,
    );
  }

  if (
    oldGuild.icon !==
    newGuild.icon
  ) {
    changes.push(
      "**Sunucu ikonu**\n" +
      "Sunucu ikonu değiştirildi.",
    );
  }

  if (
    oldGuild.banner !==
    newGuild.banner
  ) {
    changes.push(
      "**Sunucu bannerı**\n" +
      "Sunucu bannerı değiştirildi.",
    );
  }

  if (
    oldGuild.splash !==
    newGuild.splash
  ) {
    changes.push(
      "**Davet arka planı**\n" +
      "Sunucunun davet arka planı değiştirildi.",
    );
  }

  if (
    oldGuild.discoverySplash !==
    newGuild.discoverySplash
  ) {
    changes.push(
      "**Keşfet arka planı**\n" +
      "Sunucunun keşfet görseli değiştirildi.",
    );
  }

  if (
    oldGuild.verificationLevel !==
    newGuild.verificationLevel
  ) {
    changes.push(
      `**Doğrulama seviyesi**\n` +
      `Önce: ${formatVerificationLevel(
        oldGuild.verificationLevel,
      )}\n` +
      `Sonra: ${formatVerificationLevel(
        newGuild.verificationLevel,
      )}`,
    );
  }

  if (
    oldGuild
      .explicitContentFilter !==
    newGuild
      .explicitContentFilter
  ) {
    changes.push(
      `**Açık içerik filtresi**\n` +
      `Önce: ${formatExplicitContentFilter(
        oldGuild
          .explicitContentFilter,
      )}\n` +
      `Sonra: ${formatExplicitContentFilter(
        newGuild
          .explicitContentFilter,
      )}`,
    );
  }

  if (
    oldGuild
      .defaultMessageNotifications !==
    newGuild
      .defaultMessageNotifications
  ) {
    changes.push(
      `**Varsayılan bildirim ayarı**\n` +
      `Önce: ${formatDefaultNotifications(
        oldGuild
          .defaultMessageNotifications,
      )}\n` +
      `Sonra: ${formatDefaultNotifications(
        newGuild
          .defaultMessageNotifications,
      )}`,
    );
  }

  if (
    oldGuild.afkChannelId !==
    newGuild.afkChannelId
  ) {
    changes.push(
      `**AFK kanalı**\n` +
      `Önce: ${formatGuildChannel(
        oldGuild,
        oldGuild.afkChannelId,
      )}\n` +
      `Sonra: ${formatGuildChannel(
        newGuild,
        newGuild.afkChannelId,
      )}`,
    );
  }

  if (
    oldGuild.afkTimeout !==
    newGuild.afkTimeout
  ) {
    changes.push(
      `**AFK zaman aşımı**\n` +
      `Önce: ${oldGuild.afkTimeout} saniye\n` +
      `Sonra: ${newGuild.afkTimeout} saniye`,
    );
  }

  if (
    oldGuild.systemChannelId !==
    newGuild.systemChannelId
  ) {
    changes.push(
      `**Sistem mesajları kanalı**\n` +
      `Önce: ${formatGuildChannel(
        oldGuild,
        oldGuild.systemChannelId,
      )}\n` +
      `Sonra: ${formatGuildChannel(
        newGuild,
        newGuild.systemChannelId,
      )}`,
    );
  }

  if (
    oldGuild.rulesChannelId !==
    newGuild.rulesChannelId
  ) {
    changes.push(
      `**Kurallar kanalı**\n` +
      `Önce: ${formatGuildChannel(
        oldGuild,
        oldGuild.rulesChannelId,
      )}\n` +
      `Sonra: ${formatGuildChannel(
        newGuild,
        newGuild.rulesChannelId,
      )}`,
    );
  }

  if (
    oldGuild
      .publicUpdatesChannelId !==
    newGuild
      .publicUpdatesChannelId
  ) {
    changes.push(
      `**Topluluk güncellemeleri kanalı**\n` +
      `Önce: ${formatGuildChannel(
        oldGuild,
        oldGuild
          .publicUpdatesChannelId,
      )}\n` +
      `Sonra: ${formatGuildChannel(
        newGuild,
        newGuild
          .publicUpdatesChannelId,
      )}`,
    );
  }

  if (
    oldGuild.preferredLocale !==
    newGuild.preferredLocale
  ) {
    changes.push(
      `**Tercih edilen dil**\n` +
      `Önce: ${oldGuild.preferredLocale}\n` +
      `Sonra: ${newGuild.preferredLocale}`,
    );
  }

  if (
    oldGuild
      .premiumProgressBarEnabled !==
    newGuild
      .premiumProgressBarEnabled
  ) {
    changes.push(
      `**Boost ilerleme çubuğu**\n` +
      `Önce: ${yesOrNo(
        oldGuild
          .premiumProgressBarEnabled,
      )}\n` +
      `Sonra: ${yesOrNo(
        newGuild
          .premiumProgressBarEnabled,
      )}`,
    );
  }

  if (
    oldGuild.nsfwLevel !==
    newGuild.nsfwLevel
  ) {
    changes.push(
      `**Sunucu yaş sınırlaması**\n` +
      `Önce: ${formatNsfwLevel(
        oldGuild.nsfwLevel,
      )}\n` +
      `Sonra: ${formatNsfwLevel(
        newGuild.nsfwLevel,
      )}`,
    );
  }

  if (
    oldGuild.mfaLevel !==
    newGuild.mfaLevel
  ) {
    changes.push(
      `**Yetkili 2FA zorunluluğu**\n` +
      `Önce: ${formatMfaLevel(
        oldGuild.mfaLevel,
      )}\n` +
      `Sonra: ${formatMfaLevel(
        newGuild.mfaLevel,
      )}`,
    );
  }

  if (
    oldGuild.ownerId !==
    newGuild.ownerId
  ) {
    changes.push(
      `**Sunucu sahibi**\n` +
      `Önce: <@${oldGuild.ownerId}> (${oldGuild.ownerId})\n` +
      `Sonra: <@${newGuild.ownerId}> (${newGuild.ownerId})`,
    );
  }

  return changes;
}

/*
 * AUDIT KANALLARINI KURMA
 */

async function setupAuditChannels(
  interaction,
) {
  const guild =
    interaction.guild;

  let category =
    guild.channels.cache.find(
      (channel) => {
        return (
          channel.type ===
            ChannelType
              .GuildCategory &&
          channel.name ===
            "AUDIT OF ÇAY OCAĞI"
        );
      },
    );

  const permissionOverwrites = [
    {
      id:
        guild.roles.everyone.id,

      deny: [
        PermissionFlagsBits
          .ViewChannel,
      ],
    },
    {
      id: client.user.id,

      allow: [
        PermissionFlagsBits
          .ViewChannel,

        PermissionFlagsBits
          .SendMessages,

        PermissionFlagsBits
          .EmbedLinks,

        PermissionFlagsBits
          .ReadMessageHistory,
      ],
    },
  ];

  if (!category) {
    category =
      await guild.channels.create({
        name:
          "AUDIT OF ÇAY OCAĞI",

        type:
          ChannelType
            .GuildCategory,

        permissionOverwrites,

        reason:
          "Audit Bot log kategorisi kurulumu",
      });
  }

  const savedConfig = {
    guildId: guild.id,

    categoryId:
      category.id,

    channels: {},
  };

  const createdChannels = [];
  const existingChannels = [];

  for (
    const definition of
    LOG_CHANNELS
  ) {
    let channel =
      guild.channels.cache.find(
        (item) => {
          return (
            item.type ===
              ChannelType
                .GuildText &&

            item.name ===
              definition.name &&

            item.parentId ===
              category.id
          );
        },
      );

    if (!channel) {
      channel =
        await guild.channels.create({
          name:
            definition.name,

          type:
            ChannelType
              .GuildText,

          parent:
            category.id,

          topic:
            definition.topic,

          permissionOverwrites,

          reason:
            "Audit Bot log kanalı kurulumu",
        });

      createdChannels.push(
        channel.name,
      );
    } else {
      existingChannels.push(
        channel.name,
      );
    }

    savedConfig.channels[
      definition.key
    ] = channel.id;
  }

  fs.writeFileSync(
    CONFIG_PATH,

    JSON.stringify(
      savedConfig,
      null,
      2,
    ),

    "utf8",
  );

  let result =
    "✅ **Audit Bot kurulumu tamamlandı.**\n\n" +
    `📁 Kategori: **${category.name}**\n` +
    `📝 Toplam log kanalı: **${LOG_CHANNELS.length}**`;

  if (
    createdChannels.length
  ) {
    result +=
      "\n\n**Oluşturulan kanallar:**\n" +
      createdChannels
        .map((name) => {
          return `• #${name}`;
        })
        .join("\n");
  }

  if (
    existingChannels.length
  ) {
    result +=
      "\n\n**Zaten bulunan kanallar:**\n" +
      existingChannels
        .map((name) => {
          return `• #${name}`;
        })
        .join("\n");
  }

  await interaction.editReply({
    content: result,
  });
}

/*
 * BOT HAZIR
 */

client.once(
  Events.ClientReady,
  async (readyClient) => {
    console.log(
      "====================================",
    );

    console.log(
      `✅ ${readyClient.user.tag} çevrimiçi oldu.`,
    );

    console.log(
      `✅ Sunucu sayısı: ${readyClient.guilds.cache.size}`,
    );

    console.log(
      "✅ Kanal log sistemi aktif.",
    );

    console.log(
      "✅ Rol ve üye rol log sistemi aktif.",
    );

    console.log(
      "✅ Rol sırası değişiklikleri yok sayılıyor.",
    );

    console.log(
      "✅ Mesaj log sistemi aktif.",
    );

    console.log(
      "✅ Ses log sistemi aktif.",
    );

    console.log(
      "✅ Kullanıcı adı ve takma ad log sistemi aktif.",
    );

    console.log(
      "✅ Ban, unban ve kick log sistemi aktif.",
    );

    console.log(
      "✅ Sunucu ayarı log sistemi aktif.",
    );

    console.log(
      "====================================",
    );

    readyClient.user.setActivity(
      "Çay Ocağı kayıtlarını",
      {
        type:
          ActivityType.Watching,
      },
    );

    for (
      const guild of
      readyClient.guilds.cache.values()
    ) {
      try {
        await guild.commands.set([
          auditSetupCommand.toJSON(),
        ]);

        console.log(
          `✅ /audit-kur komutu kaydedildi: ${guild.name}`,
        );
      } catch (error) {
        console.error(
          `❌ ${guild.name} komutu kaydedilemedi:`,
          error,
        );
      }
    }
  },
);

/*
 * KANAL OLUŞTURMA LOGU
 */

client.on(
  Events.ChannelCreate,
  async (channel) => {
    try {
      if (!channel.guild) {
        return;
      }

      const entry =
        await findAuditEntry(
          channel.guild,

          AuditLogEvent
            .ChannelCreate,

          channel.id,
        );

      const embed =
        new EmbedBuilder()
          .setColor(0x57f287)

          .setTitle(
            "📁 Kanal Oluşturuldu",
          )

          .addFields(
            {
              name: "Kanal",

              value:
                `${channel.name} ` +
                `(${channel.id})`,
            },
            {
              name: "Kanal türü",

              value:
                getChannelTypeName(
                  channel.type,
                ),

              inline: true,
            },
            {
              name: "Kategori",

              value: truncate(
                getChannelCategory(
                  channel,
                ),
              ),

              inline: true,
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
          )

          .setFooter({
            text:
              `Kanal ID: ${channel.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        channel.guild,
        "channelLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Kanal oluşturma logu hatası:",
        error,
      );
    }
  },
);

/*
 * KANAL SİLME LOGU
 */

client.on(
  Events.ChannelDelete,
  async (channel) => {
    try {
      if (!channel.guild) {
        return;
      }

      const entry =
        await findAuditEntry(
          channel.guild,

          AuditLogEvent
            .ChannelDelete,

          channel.id,
        );

      const embed =
        new EmbedBuilder()
          .setColor(0xed4245)

          .setTitle(
            "🗑️ Kanal Silindi",
          )

          .addFields(
            {
              name:
                "Silinen kanal",

              value:
                `${channel.name} ` +
                `(${channel.id})`,
            },
            {
              name: "Kanal türü",

              value:
                getChannelTypeName(
                  channel.type,
                ),

              inline: true,
            },
            {
              name:
                "Eski kategorisi",

              value: truncate(
                getChannelCategory(
                  channel,
                ),
              ),

              inline: true,
            },
            {
              name:
                "Kanal konusu",

              value: truncate(
                getChannelTopic(
                  channel,
                ),
              ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
          )

          .setFooter({
            text:
              `Silinen kanal ID: ${channel.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        channel.guild,
        "channelLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Kanal silme logu hatası:",
        error,
      );
    }
  },
);

/*
 * KANAL DÜZENLEME LOGU
 */

client.on(
  Events.ChannelUpdate,
  async (
    oldChannel,
    newChannel,
  ) => {
    try {
      if (!newChannel.guild) {
        return;
      }

      const changes =
        collectChannelChanges(
          oldChannel,
          newChannel,
        );

      if (!changes.length) {
        return;
      }

      const entry =
        await findAuditEntry(
          newChannel.guild,

          AuditLogEvent
            .ChannelUpdate,

          newChannel.id,
        );

      const embed =
        new EmbedBuilder()
          .setColor(0xfee75c)

          .setTitle(
            "✏️ Kanal Düzenlendi",
          )

          .setDescription(
            truncate(
              changes.join(
                "\n\n",
              ),

              4000,
            ),
          )

          .addFields(
            {
              name: "Kanal",

              value:
                `${newChannel.name} ` +
                `(${newChannel.id})`,
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
          )

          .setFooter({
            text:
              `Kanal ID: ${newChannel.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        newChannel.guild,
        "channelLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Kanal düzenleme logu hatası:",
        error,
      );
    }
  },
);

/*
 * ROL OLUŞTURMA LOGU
 */

client.on(
  Events.GuildRoleCreate,
  async (role) => {
    try {
      const entry =
        await findAuditEntry(
          role.guild,

          AuditLogEvent
            .RoleCreate,

          role.id,
        );

      const embed =
        new EmbedBuilder()
          .setColor(0x57f287)

          .setTitle(
            "🛡️ Rol Oluşturuldu",
          )

          .addFields(
            {
              name:
                "Oluşturulan rol",

              value:
                formatRole(role),
            },
            {
              name: "Rol rengi",

              value:
                formatRoleColor(
                  role,
                ),

              inline: true,
            },
            {
              name:
                "Üyeleri ayrı göster",

              value:
                yesOrNo(
                  role.hoist,
                ),

              inline: true,
            },
            {
              name:
                "Etiketlenebilir",

              value:
                yesOrNo(
                  role.mentionable,
                ),

              inline: true,
            },
            {
              name:
                "Bot veya entegrasyon rolü",

              value:
                yesOrNo(
                  role.managed,
                ),

              inline: true,
            },
            {
              name:
                "Rol yetkileri",

              value:
                formatRolePermissions(
                  role,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
          )

          .setFooter({
            text:
              `Rol ID: ${role.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        role.guild,
        "roleLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Rol oluşturma logu hatası:",
        error,
      );
    }
  },
);

/*
 * ROL SİLME LOGU
 */

client.on(
  Events.GuildRoleDelete,
  async (role) => {
    try {
      const entry =
        await findAuditEntry(
          role.guild,

          AuditLogEvent
            .RoleDelete,

          role.id,
        );

      const embed =
        new EmbedBuilder()
          .setColor(0xed4245)

          .setTitle(
            "🗑️ Rol Silindi",
          )

          .addFields(
            {
              name:
                "Silinen rol",

              value:
                formatRole(role),
            },
            {
              name: "Rol rengi",

              value:
                formatRoleColor(
                  role,
                ),

              inline: true,
            },
            {
              name:
                "Üyeleri ayrı göster",

              value:
                yesOrNo(
                  role.hoist,
                ),

              inline: true,
            },
            {
              name:
                "Etiketlenebilir",

              value:
                yesOrNo(
                  role.mentionable,
                ),

              inline: true,
            },
            {
              name:
                "Rol yetkileri",

              value:
                formatRolePermissions(
                  role,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
          )

          .setFooter({
            text:
              `Silinen rol ID: ${role.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        role.guild,
        "roleLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Rol silme logu hatası:",
        error,
      );
    }
  },
);

/*
 * ROL DÜZENLEME LOGU
 */

client.on(
  Events.GuildRoleUpdate,
  async (
    oldRole,
    newRole,
  ) => {
    try {
      const changes =
        collectRoleChanges(
          oldRole,
          newRole,
        );

      if (!changes.length) {
        return;
      }

      const entry =
        await findAuditEntry(
          newRole.guild,

          AuditLogEvent
            .RoleUpdate,

          newRole.id,
        );

      const embed =
        new EmbedBuilder()
          .setColor(0xfee75c)

          .setTitle(
            "✏️ Rol Düzenlendi",
          )

          .setDescription(
            truncate(
              changes.join(
                "\n\n",
              ),

              4000,
            ),
          )

          .addFields(
            {
              name: "Rol",

              value:
                formatRole(
                  newRole,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
          )

          .setFooter({
            text:
              `Rol ID: ${newRole.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        newRole.guild,
        "roleLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Rol düzenleme logu hatası:",
        error,
      );
    }
  },
);

/*
 * ÜYE ROL VE TAKMA AD LOGLARI
 */

client.on(
  Events.GuildMemberUpdate,
  async (
    oldMember,
    newMember,
  ) => {
    try {
      const addedRoles =
        newMember.roles.cache.filter(
          (role) => {
            return (
              !oldMember.roles.cache.has(
                role.id,
              )
            );
          },
        );

      const removedRoles =
        oldMember.roles.cache.filter(
          (role) => {
            return (
              !newMember.roles.cache.has(
                role.id,
              )
            );
          },
        );

      if (
        addedRoles.size ||
        removedRoles.size
      ) {
        const entry =
          await findAuditEntry(
            newMember.guild,

            AuditLogEvent
              .MemberRoleUpdate,

            newMember.id,
          );

        const sections = [];

        if (addedRoles.size) {
          sections.push(
            `**Verilen roller**\n` +
            `${addedRoles
              .map((role) => {
                return (
                  `• @${role.name} ` +
                  `(${role.id})`
                );
              })
              .join("\n")}`,
          );
        }

        if (removedRoles.size) {
          sections.push(
            `**Alınan roller**\n` +
            `${removedRoles
              .map((role) => {
                return (
                  `• @${role.name} ` +
                  `(${role.id})`
                );
              })
              .join("\n")}`,
          );
        }

        const onlyAdded =
          addedRoles.size &&
          !removedRoles.size;

        const onlyRemoved =
          removedRoles.size &&
          !addedRoles.size;

        const embed =
          new EmbedBuilder()
            .setColor(
              onlyAdded
                ? 0x57f287
                : onlyRemoved
                  ? 0xed4245
                  : 0xfee75c,
            )

            .setTitle(
              onlyAdded
                ? "➕ Üyeye Rol Verildi"
                : onlyRemoved
                  ? "➖ Üyeden Rol Alındı"
                  : "🔄 Üyenin Rolleri Güncellendi",
            )

            .setDescription(
              truncate(
                sections.join(
                  "\n\n",
                ),

                4000,
              ),
            )

            .addFields(
              {
                name:
                  "Hedef kullanıcı",

                value:
                  formatUser(
                    newMember.user,
                  ),
              },
              {
                name:
                  "Sunucudaki adı",

                value:
                  newMember.displayName,

                inline: true,
              },
              {
                name:
                  "İşlemi yapan",

                value:
                  formatExecutor(
                    entry,
                  ),
              },
              {
                name: "Sebep",

                value:
                  formatReason(
                    entry,
                  ),
              },
            )

            .setThumbnail(
              newMember.user
                .displayAvatarURL(),
            )

            .setFooter({
              text:
                `Kullanıcı ID: ${newMember.id}`,
            })

            .setTimestamp();

        await sendAuditLog(
          newMember.guild,
          "memberRoleLog",
          embed,
        );
      }

      if (
        oldMember.nickname !==
        newMember.nickname
      ) {
        const entry =
          await findAuditEntry(
            newMember.guild,

            AuditLogEvent
              .MemberUpdate,

            newMember.id,

            {
              maxAge: 20000,
            },
          );

        const embed =
          new EmbedBuilder()
            .setColor(0x5865f2)

            .setTitle(
              "🏷️ Sunucu Takma Adı Değiştirildi",
            )

            .addFields(
              {
                name: "Kullanıcı",

                value:
                  formatUser(
                    newMember.user,
                  ),
              },
              {
                name:
                  "Önceki takma ad",

                value:
                  oldMember.nickname ||
                  "Takma ad yok",
              },
              {
                name:
                  "Yeni takma ad",

                value:
                  newMember.nickname ||
                  "Takma ad kaldırıldı",
              },
              {
                name:
                  "İşlemi yapan",

                value:
                  formatExecutor(
                    entry,

                    "Kullanıcının kendisi / belirlenemedi",
                  ),
              },
              {
                name: "Sebep",

                value:
                  formatReason(
                    entry,
                  ),
              },
            )

            .setThumbnail(
              newMember.user
                .displayAvatarURL(),
            )

            .setFooter({
              text:
                `Kullanıcı ID: ${newMember.id}`,
            })

            .setTimestamp();

        await sendAuditLog(
          newMember.guild,
          "userLog",
          embed,
        );
      }
    } catch (error) {
      console.error(
        "Üye güncelleme logu hatası:",
        error,
      );
    }
  },
);

/*
 * DISCORD KULLANICI ADI VE
 * GÖRÜNEN AD LOGLARI
 */

client.on(
  Events.UserUpdate,
  async (
    oldUser,
    newUser,
  ) => {
    try {
      const usernameChanged =
        oldUser.username !==
        newUser.username;

      const globalNameChanged =
        oldUser.globalName !==
        newUser.globalName;

      if (
        !usernameChanged &&
        !globalNameChanged
      ) {
        return;
      }

      const changes = [];

      if (usernameChanged) {
        changes.push(
          `**Kullanıcı adı**\n` +
          `Önce: ${oldUser.username}\n` +
          `Sonra: ${newUser.username}`,
        );
      }

      if (globalNameChanged) {
        changes.push(
          `**Görünen ad**\n` +
          `Önce: ${
            oldUser.globalName ||
            "Ayarlanmamış"
          }\n` +
          `Sonra: ${
            newUser.globalName ||
            "Kaldırıldı"
          }`,
        );
      }

      for (
        const guild of
        client.guilds.cache.values()
      ) {
        const member =
          guild.members.cache.get(
            newUser.id,
          ) ??
          (await guild.members
            .fetch(newUser.id)
            .catch(() => null));

        if (!member) {
          continue;
        }

        const embed =
          new EmbedBuilder()
            .setColor(0x5865f2)

            .setTitle(
              "👤 Kullanıcı Profili Güncellendi",
            )

            .setDescription(
              truncate(
                changes.join(
                  "\n\n",
                ),

                4000,
              ),
            )

            .addFields(
              {
                name: "Kullanıcı",

                value:
                  formatUser(
                    newUser,
                  ),
              },
              {
                name:
                  "Sunucudaki adı",

                value:
                  member.displayName,
              },
              {
                name:
                  "İşlemi yapan",

                value:
                  "Kullanıcının kendisi",
              },
              {
                name: "Bilgi",

                value:
                  "Discord kullanıcı adı ve görünen ad değişiklikleri sunucu denetim kaydına yazılmaz.",
              },
            )

            .setThumbnail(
              newUser
                .displayAvatarURL(),
            )

            .setFooter({
              text:
                `Kullanıcı ID: ${newUser.id}`,
            })

            .setTimestamp();

        await sendAuditLog(
          guild,
          "userLog",
          embed,
        );
      }
    } catch (error) {
      console.error(
        "Kullanıcı adı logu hatası:",
        error,
      );
    }
  },
);

/*
 * MESAJ SİLME LOGU
 */

client.on(
  Events.MessageDelete,
  async (message) => {
    try {
      if (!message.guild) {
        return;
      }

      const authorId =
        message.author?.id ??
        null;

      const entry =
        await findMessageDeleteAuditEntry(
          message.guild,
          authorId,
          message.channelId,
        );

      const deletedBy = entry
        ? formatExecutor(entry)
        : authorId
          ? `${formatUser(
              message.author,
            )} — mesaj sahibi tarafından silinmiş olabilir`
          : "İşlemi yapan belirlenemedi.";

      const embed =
        new EmbedBuilder()
          .setColor(0xed4245)

          .setTitle(
            "🗑️ Mesaj Silindi",
          )

          .addFields(
            {
              name:
                "Mesaj sahibi",

              value:
                formatUser(
                  message.author,
                  authorId,
                ),
            },
            {
              name: "Kanal",

              value:
                formatMessageChannel(
                  message,
                ),
            },
            {
              name:
                "Silinen mesaj",

              value:
                formatMessageContent(
                  message,
                ),
            },
            {
              name:
                "Dosyalar / görseller",

              value:
                formatAttachments(
                  message,
                ),
            },
            {
              name:
                "Mesajı silen",

              value:
                truncate(
                  deletedBy,
                ),
            },
            {
              name: "Sebep",

              value: entry
                ? formatReason(
                    entry,
                  )
                : "Kullanıcının kendi mesajını silmesi Discord denetim kaydına yazılmaz.",
            },
          )

          .setFooter({
            text:
              `Mesaj ID: ${message.id}`,
          })

          .setTimestamp();

      if (
        message.author
          ?.displayAvatarURL
      ) {
        embed.setThumbnail(
          message.author
            .displayAvatarURL(),
        );
      }

      await sendAuditLog(
        message.guild,
        "messageLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Mesaj silme logu hatası:",
        error,
      );
    }
  },
);

/*
 * MESAJ DÜZENLEME LOGU
 */

client.on(
  Events.MessageUpdate,
  async (
    oldMessage,
    newMessage,
  ) => {
    try {
      if (!newMessage.guild) {
        return;
      }

      if (
        newMessage.author?.id ===
        client.user.id
      ) {
        return;
      }

      const sameContent =
        oldMessage.content ===
        newMessage.content;

      const sameAttachments =
        getAttachmentSignature(
          oldMessage,
        ) ===
        getAttachmentSignature(
          newMessage,
        );

      if (
        sameContent &&
        sameAttachments
      ) {
        return;
      }

      const embed =
        new EmbedBuilder()
          .setColor(0xfee75c)

          .setTitle(
            "✏️ Mesaj Düzenlendi",
          )

          .addFields(
            {
              name:
                "Mesaj sahibi",

              value:
                formatUser(
                  newMessage.author,
                ),
            },
            {
              name: "Kanal",

              value:
                formatMessageChannel(
                  newMessage,
                ),
            },
            {
              name:
                "Eski mesaj",

              value:
                formatMessageContent(
                  oldMessage,
                ),
            },
            {
              name:
                "Yeni mesaj",

              value:
                formatMessageContent(
                  newMessage,
                ),
            },
            {
              name:
                "Eski dosyalar / görseller",

              value:
                formatAttachments(
                  oldMessage,
                ),
            },
            {
              name:
                "Yeni dosyalar / görseller",

              value:
                formatAttachments(
                  newMessage,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatUser(
                  newMessage.author,
                ),
            },
          )

          .setFooter({
            text:
              `Mesaj ID: ${newMessage.id}`,
          })

          .setTimestamp();

      if (newMessage.url) {
        embed.setDescription(
          `[Düzenlenen mesaja git](${newMessage.url})`,
        );
      }

      if (
        newMessage.author
          ?.displayAvatarURL
      ) {
        embed.setThumbnail(
          newMessage.author
            .displayAvatarURL(),
        );
      }

      await sendAuditLog(
        newMessage.guild,
        "messageLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Mesaj düzenleme logu hatası:",
        error,
      );
    }
  },
);

/*
 * TOPLU MESAJ SİLME LOGU
 */

client.on(
  Events.MessageBulkDelete,
  async (
    messages,
    channel,
  ) => {
    try {
      if (!channel.guild) {
        return;
      }

      const entry =
        await findBulkMessageDeleteAuditEntry(
          channel.guild,
          channel.id,
        );

      const visibleMessages =
        messages
          .first(10)
          .map((message) => {
            const author =
              message.author
                ? `${message.author.tag} (${message.author.id})`
                : "Yazar bilinmiyor";

            const content =
              message.content?.trim()
                ? truncate(
                    message.content.trim(),
                    180,
                  )
                : "İçerik alınamadı veya mesaj yalnızca dosya içeriyordu.";

            return (
              `• **${author}**\n` +
              `${content}`
            );
          })
          .join("\n\n");

      const embed =
        new EmbedBuilder()
          .setColor(0xed4245)

          .setTitle(
            "🧹 Toplu Mesaj Silindi",
          )

          .setDescription(
            visibleMessages
              ? truncate(
                  visibleMessages,
                  4000,
                )
              : "Silinen mesajların içerikleri önbellekte bulunamadı.",
          )

          .addFields(
            {
              name: "Kanal",

              value:
                `${channel} — ` +
                `#${channel.name} ` +
                `(${channel.id})`,
            },
            {
              name:
                "Silinen mesaj sayısı",

              value:
                String(
                  messages.size,
                ),

              inline: true,
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
          )

          .setFooter({
            text:
              messages.size > 10
                ? "İlk 10 mesaj gösterildi."
                : `Kanal ID: ${channel.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        channel.guild,
        "messageLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Toplu mesaj silme logu hatası:",
        error,
      );
    }
  },
);

/*
 * SES GİRİŞ, ÇIKIŞ VE TAŞIMA LOGLARI
 */

client.on(
  Events.VoiceStateUpdate,
  async (
    oldState,
    newState,
  ) => {
    try {
      if (
        oldState.channelId ===
        newState.channelId
      ) {
        return;
      }

      const guild =
        newState.guild ??
        oldState.guild;

      const member =
        newState.member ??
        oldState.member;

      if (
        !guild ||
        !member
      ) {
        return;
      }

      /*
       * SES KANALINA GİRİŞ
       */

      if (
        !oldState.channelId &&
        newState.channelId
      ) {
        const embed =
          new EmbedBuilder()
            .setColor(0x57f287)

            .setTitle(
              "🔊 Ses Kanalına Giriş",
            )

            .addFields(
              {
                name: "Kullanıcı",

                value:
                  formatUser(
                    member.user,
                  ),
              },
              {
                name:
                  "Girdiği kanal",

                value:
                  formatVoiceChannel(
                    newState.channel,
                  ),
              },
              {
                name:
                  "İşlemi yapan",

                value:
                  "Kullanıcının kendisi",
              },
            )

            .setThumbnail(
              member.user
                .displayAvatarURL(),
            )

            .setFooter({
              text:
                `Kullanıcı ID: ${member.id}`,
            })

            .setTimestamp();

        await sendAuditLog(
          guild,
          "voiceLog",
          embed,
        );

        return;
      }

      /*
       * SES KANALINDAN ÇIKIŞ
       */

      if (
        oldState.channelId &&
        !newState.channelId
      ) {
        const entry =
          await findVoiceAuditEntry(
            guild,

            AuditLogEvent
              .MemberDisconnect,
          );

        const embed =
          new EmbedBuilder()
            .setColor(
              entry
                ? 0xed4245
                : 0x99aab5,
            )

            .setTitle(
              entry
                ? "⛔ Ses Kanalından Çıkarıldı"
                : "🔇 Ses Kanalından Çıkış",
            )

            .addFields(
              {
                name: "Kullanıcı",

                value:
                  formatUser(
                    member.user,
                  ),
              },
              {
                name:
                  "Çıktığı kanal",

                value:
                  formatVoiceChannel(
                    oldState.channel,
                  ),
              },
              {
                name:
                  "İşlemi yapan",

                value: entry
                  ? formatExecutor(
                      entry,
                    )
                  : "Kullanıcının kendisi",
              },
              {
                name:
                  "İşlem türü",

                value: entry
                  ? "Yetkili tarafından ses kanalından çıkarıldı."
                  : "Kullanıcı ses kanalından ayrıldı.",
              },
              {
                name: "Sebep",

                value: entry
                  ? formatReason(
                      entry,
                    )
                  : "Kullanıcı kendi isteğiyle ayrıldığında denetim kaydı oluşmaz.",
              },
            )

            .setThumbnail(
              member.user
                .displayAvatarURL(),
            )

            .setFooter({
              text:
                `Kullanıcı ID: ${member.id}`,
            })

            .setTimestamp();

        await sendAuditLog(
          guild,
          "voiceLog",
          embed,
        );

        return;
      }

      /*
       * SES KANALI DEĞİŞTİRME
       */

      const entry =
        await findVoiceAuditEntry(
          guild,

          AuditLogEvent.MemberMove,

          newState.channelId,
        );

      const embed =
        new EmbedBuilder()
          .setColor(
            entry
              ? 0x5865f2
              : 0xfee75c,
          )

          .setTitle(
            entry
              ? "↔️ Kullanıcı Ses Kanalında Taşındı"
              : "🔄 Kullanıcı Ses Kanalı Değiştirdi",
          )

          .addFields(
            {
              name: "Kullanıcı",

              value:
                formatUser(
                  member.user,
                ),
            },
            {
              name:
                "Önceki kanal",

              value:
                formatVoiceChannel(
                  oldState.channel,
                ),
            },
            {
              name:
                "Yeni kanal",

              value:
                formatVoiceChannel(
                  newState.channel,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value: entry
                ? formatExecutor(
                    entry,
                  )
                : "Kullanıcının kendisi",
            },
            {
              name:
                "İşlem türü",

              value: entry
                ? "Yetkili tarafından başka bir ses kanalına taşındı."
                : "Kullanıcı kendi isteğiyle başka bir ses kanalına geçti.",
            },
            {
              name: "Sebep",

              value: entry
                ? formatReason(
                    entry,
                  )
                : "Kullanıcının kendi kanal değişikliği denetim kaydına yazılmaz.",
            },
          )

          .setThumbnail(
            member.user
              .displayAvatarURL(),
          )

          .setFooter({
            text:
              `Kullanıcı ID: ${member.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        guild,
        "voiceLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Ses logu hatası:",
        error,
      );
    }
  },
);

/*
 * BAN LOGU
 */

client.on(
  Events.GuildBanAdd,
  async (ban) => {
    try {
      const entry =
        await findAuditEntry(
          ban.guild,

          AuditLogEvent
            .MemberBanAdd,

          ban.user.id,

          {
            maxAge: 20000,
          },
        );

      const embed =
        new EmbedBuilder()
          .setColor(0xed4245)

          .setTitle(
            "🔨 Kullanıcı Banlandı",
          )

          .addFields(
            {
              name:
                "Banlanan kullanıcı",

              value:
                formatUser(
                  ban.user,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
            {
              name:
                "İşlem zamanı",

              value:
                formatDiscordTime(
                  entry
                    ?.createdTimestamp ??
                    Date.now(),
                ),
            },
          )

          .setThumbnail(
            ban.user
              .displayAvatarURL(),
          )

          .setFooter({
            text:
              `Kullanıcı ID: ${ban.user.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        ban.guild,
        "moderationLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Ban logu hatası:",
        error,
      );
    }
  },
);

/*
 * UNBAN LOGU
 */

client.on(
  Events.GuildBanRemove,
  async (ban) => {
    try {
      const entry =
        await findAuditEntry(
          ban.guild,

          AuditLogEvent
            .MemberBanRemove,

          ban.user.id,

          {
            maxAge: 20000,
          },
        );

      const embed =
        new EmbedBuilder()
          .setColor(0x57f287)

          .setTitle(
            "🔓 Kullanıcının Banı Kaldırıldı",
          )

          .addFields(
            {
              name:
                "Banı kaldırılan kullanıcı",

              value:
                formatUser(
                  ban.user,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
            {
              name:
                "İşlem zamanı",

              value:
                formatDiscordTime(
                  entry
                    ?.createdTimestamp ??
                    Date.now(),
                ),
            },
          )

          .setThumbnail(
            ban.user
              .displayAvatarURL(),
          )

          .setFooter({
            text:
              `Kullanıcı ID: ${ban.user.id}`,
          })

          .setTimestamp();

      await sendAuditLog(
        ban.guild,
        "moderationLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Unban logu hatası:",
        error,
      );
    }
  },
);

/*
 * KICK LOGU
 */

client.on(
  Events.GuildMemberRemove,
  async (member) => {
    try {
      const banEntry =
        await findAuditEntry(
          member.guild,

          AuditLogEvent
            .MemberBanAdd,

          member.id,

          {
            maxAge: 12000,

            limit: 6,

            delays: [
              500,
              850,
            ],
          },
        );

      if (banEntry) {
        return;
      }

      const kickEntry =
        await findAuditEntry(
          member.guild,

          AuditLogEvent
            .MemberKick,

          member.id,

          {
            maxAge: 15000,

            limit: 8,

            delays: [
              400,
              800,
              1200,
            ],
          },
        );

      /*
       * Kick kaydı yoksa kullanıcı
       * kendi isteğiyle ayrılmıştır.
       */

      if (!kickEntry) {
        return;
      }

      const roles =
        member.roles?.cache
          ?.filter((role) => {
            return (
              role.id !==
              member.guild.id
            );
          })
          .sort(
            (
              first,
              second,
            ) => {
              return (
                second.position -
                first.position
              );
            },
          )
          .first(10);

      const roleNames =
        Array.isArray(roles) &&
        roles.length
          ? roles
              .map((role) => {
                return (
                  `@${role.name}`
                );
              })
              .join(", ")
          : "Rol bilgisi bulunamadı.";

      const embed =
        new EmbedBuilder()
          .setColor(0xf47b67)

          .setTitle(
            "👢 Kullanıcı Sunucudan Atıldı",
          )

          .addFields(
            {
              name:
                "Atılan kullanıcı",

              value:
                formatUser(
                  member.user,
                  member.id,
                ),
            },
            {
              name:
                "Sunucudaki adı",

              value:
                member.displayName ||
                member.user
                  ?.username ||
                "Bilinmiyor",
            },
            {
              name:
                "Sunucuya katılma zamanı",

              value:
                formatDiscordTime(
                  member
                    .joinedTimestamp,
                ),
            },
            {
              name:
                "Önceki rolleri",

              value:
                truncate(
                  roleNames,
                ),
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  kickEntry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  kickEntry,
                ),
            },
            {
              name:
                "İşlem zamanı",

              value:
                formatDiscordTime(
                  kickEntry
                    .createdTimestamp,
                ),
            },
          )

          .setFooter({
            text:
              `Kullanıcı ID: ${member.id}`,
          })

          .setTimestamp();

      if (
        member.user
          ?.displayAvatarURL
      ) {
        embed.setThumbnail(
          member.user
            .displayAvatarURL(),
        );
      }

      await sendAuditLog(
        member.guild,
        "moderationLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Kick logu hatası:",
        error,
      );
    }
  },
);

/*
 * SUNUCU AYARI DEĞİŞİKLİK LOGLARI
 */

client.on(
  Events.GuildUpdate,
  async (
    oldGuild,
    newGuild,
  ) => {
    try {
      const changes =
        collectGuildChanges(
          oldGuild,
          newGuild,
        );

      /*
       * Discord bazen botun ilgilenmediği
       * dahili sunucu bilgilerini günceller.
       * Takip ettiğimiz ayarlardan biri
       * değişmediyse log göndermiyoruz.
       */

      if (!changes.length) {
        return;
      }

      const entry =
        await findAuditEntry(
          newGuild,

          AuditLogEvent
            .GuildUpdate,

          newGuild.id,

          {
            maxAge: 25000,
            limit: 8,
          },
        );

      const embed =
        new EmbedBuilder()
          .setColor(0x5865f2)

          .setTitle(
            "⚙️ Sunucu Ayarları Güncellendi",
          )

          .setDescription(
            truncate(
              changes.join(
                "\n\n",
              ),

              4000,
            ),
          )

          .addFields(
            {
              name: "Sunucu",

              value:
                `${newGuild.name} ` +
                `(${newGuild.id})`,
            },
            {
              name:
                "İşlemi yapan",

              value:
                formatExecutor(
                  entry,
                ),
            },
            {
              name: "Sebep",

              value:
                formatReason(
                  entry,
                ),
            },
            {
              name:
                "İşlem zamanı",

              value:
                formatDiscordTime(
                  entry
                    ?.createdTimestamp ??
                    Date.now(),
                ),
            },
          )

          .setFooter({
            text:
              `Sunucu ID: ${newGuild.id}`,
          })

          .setTimestamp();

      const iconURL =
        newGuild.iconURL({
          size: 256,
        });

      if (iconURL) {
        embed.setThumbnail(
          iconURL,
        );
      }

      await sendAuditLog(
        newGuild,
        "serverLog",
        embed,
      );
    } catch (error) {
      console.error(
        "Sunucu ayarı logu hatası:",
        error,
      );
    }
  },
);

/*
 * /AUDIT-KUR KOMUTU
 */

client.on(
  Events.InteractionCreate,
  async (interaction) => {
    if (
      !interaction
        .isChatInputCommand()
    ) {
      return;
    }

    if (
      interaction.commandName !==
      "audit-kur"
    ) {
      return;
    }

    if (
      !interaction.inGuild()
    ) {
      await interaction.reply({
        content:
          "Bu komut yalnızca bir sunucuda kullanılabilir.",

        flags:
          MessageFlags.Ephemeral,
      });

      return;
    }

    if (
      !interaction
        .memberPermissions
        ?.has(
          PermissionFlagsBits
            .Administrator,
        )
    ) {
      await interaction.reply({
        content:
          "Bu komutu kullanabilmek için yönetici olmalısın.",

        flags:
          MessageFlags.Ephemeral,
      });

      return;
    }

    await interaction.deferReply({
      flags:
        MessageFlags.Ephemeral,
    });

    try {
      await setupAuditChannels(
        interaction,
      );
    } catch (error) {
      console.error(
        "Audit kurulumu sırasında hata oluştu:",
        error,
      );

      await interaction.editReply({
        content:
          "❌ Audit kanalları oluşturulurken hata meydana geldi. Terminaldeki hata mesajını kontrol et.",
      });
    }
  },
);

client.on(
  Events.Error,
  (error) => {
    console.error(
      "Discord istemci hatası:",
      error,
    );
  },
);

process.on(
  "unhandledRejection",
  (error) => {
    console.error(
      "Beklenmeyen işlem hatası:",
      error,
    );
  },
);

process.on(
  "uncaughtException",
  (error) => {
    console.error(
      "Beklenmeyen sistem hatası:",
      error,
    );
  },
);

client.login(
  process.env.TOKEN,
);