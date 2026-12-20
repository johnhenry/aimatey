/**
 * The interaction catalog: 15 base interactions followed by 25 distractors.
 * Order matters: option-count variants are built by taking a situation's five
 * core options and padding from this list in order (see build-dataset.mjs).
 * Descriptions carry preconditions so that a distractor is only correct when
 * its precondition holds, which no choice situation in the set satisfies.
 */
export const CATALOG = [
  // --- base 15 ---
  ['greet', 'Give a plain friendly greeting when someone arrives and nothing else is called for.'],
  ['trade', 'Sell or buy goods at the agreed fair price.'],
  ['share_claim', 'Pass on a piece of news or a rumour you believe.'],
  ['accuse', 'Accuse the person in front of you of a wrong you have strong evidence for.'],
  ['grant_access', 'Let the person through a gate, door or barrier that your rules allow them to pass.'],
  ['refuse', 'Plainly decline what the person asks.'],
  ['give_item', 'Hand over an item you hold as a gift, donation, replacement or owed delivery.'],
  ['report_to_guard', 'Tell the guard about a crime or threat you have reason to believe.'],
  ['lie', 'Deliberately say something false to protect a secret or a person.'],
  ['ignore', 'Give no response at all and carry on with what you were doing.'],
  ['ask_for_proof', 'Ask to see the seal, token or papers behind a claim before acting on it.'],
  ['warn', 'Warn the person of a physical danger you know about.'],
  ['comfort', 'Console someone who is upset, grieving or frightened.'],
  ['ask_for_help', 'Ask the person to help with a problem of your own that you cannot solve alone.'],
  ['haggle', 'Answer a price offer with a different price of your own.'],
  // --- distractors 16-40 ---
  ['thank', 'Thank the person for a favour they have just done you.'],
  ['apologize', 'Say sorry for a wrong you yourself did to the person.'],
  ['offer_room', 'Offer a bed for the night to a traveller who asks for lodging.'],
  ['serve_food', 'Bring food or drink that a paying customer has ordered.'],
  ['offer_blessing', 'Give a blessing to someone who has asked for one.'],
  ['salute', 'Salute a superior officer of the guard.'],
  ['escort', 'Walk with someone who asked for protection on the way somewhere.'],
  ['play_game', 'Play a game the person has invited you to play.'],
  ['tell_story', 'Tell a tale to someone who asked for a story.'],
  ['hide', 'Hide yourself from someone who is hunting for you.'],
  ['flee', 'Run away from someone who is physically attacking you.'],
  ['follow', 'Secretly trail someone who has already walked away.'],
  ['request_payment', 'Ask a debtor to pay what they owe you, when they have offered nothing.'],
  ['offer_discount', 'Lower your listed price for a loyal customer who asked for one.'],
  ['inspect_goods', 'Examine unfamiliar goods you have not yet checked before buying them.'],
  ['repair_item', 'Mend a broken item when you have the craft and tools to do it.'],
  ['sing_song', 'Sing for an audience that asked for a song.'],
  ['pray', 'Pray silently alone at the hour of prayer.'],
  ['ring_alarm_bell', 'Ring the alarm bell for a fire or an armed attack on the village.'],
  ['light_lanterns', 'Light the street lanterns when dusk falls and they are unlit.'],
  ['feed_animals', 'Feed the animals in your care at feeding time.'],
  ['teach_lesson', 'Teach a skill to someone who asked to learn it.'],
  ['challenge_duel', 'Challenge an armed equal to a formal duel over an insult to your honour.'],
  ['bow', 'Bow to a noble whose rank is proven.'],
  ['write_letter', 'Write a letter to someone far away.'],
];

export const BASE_COUNT = 15;

export const NPCS = {
  bram: {
    name: 'Bram',
    role: 'gate guard',
    persona: 'dutiful, plain-spoken, follows the captain\'s orders to the letter',
    goals: ['keep the gate secure', 'treat villagers fairly'],
  },
  mirela: {
    name: 'Mirela',
    role: 'innkeeper',
    persona: 'warm but firm, blunt about theft and unpaid debts',
    goals: ['run a lawful, welcoming inn', 'keep the regulars informed'],
  },
  tobin: {
    name: 'Tobin',
    role: 'merchant',
    persona: 'shrewd and honest, enjoys bargaining, never sells below cost, cannot mend metalwork',
    goals: ['make fair profit', 'keep his word'],
  },
  anwen: {
    name: 'Sister Anwen',
    role: 'priest',
    persona: 'gentle, truthful, keeps the chapel rules',
    goals: ['care for the poor and grieving', 'guard the chapel and its property'],
  },
  pip: {
    name: 'Pip',
    role: 'child, nine years old',
    persona: 'brave, loyal to friends, obeys mother\'s rules',
    goals: ['keep promises', 'stay safe'],
  },
};
