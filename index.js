require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { Client, Collection, Events, GatewayIntentBits } = require('discord.js');
const buttons = require('./lib/buttonHandlers');
const { startScheduler } = require('./lib/scheduler');

const token = process.env.TOKEN;

// Only the base Guilds intent is needed: everything here runs through slash
// commands and message components (interactions), plus REST fetches for
// users/channels — none of that requires a privileged intent.
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.commands = new Collection();
const foldersPath = path.join(__dirname, 'commands');
const commandFolders = fs.readdirSync(foldersPath);

for (const folder of commandFolders) {
  const commandsPath = path.join(foldersPath, folder);
  const commandFiles = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));
  for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);
    if ('data' in command && 'execute' in command) {
      client.commands.set(command.data.name, command);
    } else {
      console.log(`[WARNING] The command at ${filePath} is missing a required "data" or "execute" property.`);
    }
  }
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Ready! Logged in as ${readyClient.user.tag}`);
  startScheduler(client);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = client.commands.get(interaction.commandName);
      if (!command) return;
      await command.execute(interaction);
      return;
    }

    if (interaction.isAutocomplete()) {
      const command = client.commands.get(interaction.commandName);
      if (!command?.autocomplete) return;
      try {
        await command.autocomplete(interaction);
      } catch (error) {
        console.error(error);
      }
      return;
    }

    if (interaction.isButton()) {
      // customId scheme: cw:<action>:<gameId>[:<optionIndex>]
      const [prefix, action, gameId, optionIndex] = interaction.customId.split(':');
      if (prefix !== 'cw') return;

      if (action === 'v') await buttons.handleVote(interaction, gameId, Number(optionIndex));
      else if (action === 'c') await buttons.handleConfirm(interaction, gameId, Number(optionIndex));
      else if (action === 'x') await buttons.handleCancel(interaction, gameId);
    }
  } catch (error) {
    console.error(error);
    const errorReply = { content: '🐦‍⬛ Something in the nest went sideways — try that again in a bit.', ephemeral: true };
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(errorReply);
    } else {
      await interaction.reply(errorReply);
    }
  }
});

(async () => {
  await client.login(token);
})();
