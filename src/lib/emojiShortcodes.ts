import { applyLightSkinTone } from './emojiSkinTone'

export type EmojiShortcodeEntry = {
  emoji: string
  shortcode: string
  aliases?: string[]
  keywords?: string
}

// Comprehensive Slack/Discord/WhatsApp-style :shortcode: index with English +
// Portuguese search keywords (keywords are search-only; UI displays :shortcode:).
export const EMOJI_SHORTCODES: EmojiShortcodeEntry[] = [
  // Smileys & Emotion
  { emoji: '😀', shortcode: 'grinning', aliases: ['smile_big'], keywords: 'happy face sorrindo feliz' },
  { emoji: '😃', shortcode: 'smiley', aliases: ['happy'], keywords: 'smile face feliz sorrindo' },
  { emoji: '😄', shortcode: 'smile', keywords: 'happy joy grin feliz sorriso' },
  { emoji: '😁', shortcode: 'grin', aliases: ['beaming'], keywords: 'teeth smile sorrisao dentes' },
  { emoji: '😆', shortcode: 'laughing', aliases: ['satisfied', 'xd'], keywords: 'haha laugh rindo' },
  { emoji: '🥹', shortcode: 'holding_back_tears', aliases: ['tears_of_joy_soft', 'emotional'], keywords: 'emocionado lagrimas' },
  { emoji: '😅', shortcode: 'sweat_smile', keywords: 'nervous relief laugh nervoso alivio' },
  { emoji: '😂', shortcode: 'joy', aliases: ['lol', 'lmao', 'laugh'], keywords: 'tears laughing risada rindo chorando de rir' },
  { emoji: '🤣', shortcode: 'rofl', aliases: ['rolling_on_the_floor_laughing'], keywords: 'gargalhada rolando rindo' },
  { emoji: '🥲', shortcode: 'smiling_face_with_tear', aliases: ['happy_sad', 'smile_tear'], keywords: 'sorrindo com lagrima' },
  { emoji: '😊', shortcode: 'blush', aliases: ['smiling'], keywords: 'happy shy cute timido corado feliz' },
  { emoji: '😇', shortcode: 'innocent', aliases: ['angel', 'halo'], keywords: 'anjo santo inocente' },
  { emoji: '🙂', shortcode: 'slightly_smiling_face', aliases: ['slight_smile'], keywords: 'ok smile sorriso leve' },
  { emoji: '🙃', shortcode: 'upside_down_face', aliases: ['upside_down'], keywords: 'sarcasm silly ponta cabeca' },
  { emoji: '😉', shortcode: 'wink', keywords: 'flirt piscadinha piscar' },
  { emoji: '😌', shortcode: 'relieved', keywords: 'calm peace aliviado paz' },
  { emoji: '😍', shortcode: 'heart_eyes', aliases: ['in_love'], keywords: 'love crush apaixonado amor' },
  { emoji: '🥰', shortcode: 'smiling_face_with_hearts', aliases: ['hearts_face', 'adore'], keywords: 'love cute amando fofo' },
  { emoji: '😘', shortcode: 'kissing_heart', aliases: ['kiss'], keywords: 'beijo amor' },
  { emoji: '😋', shortcode: 'yum', aliases: ['delicious'], keywords: 'tasty food gostoso delicia' },
  { emoji: '😛', shortcode: 'stuck_out_tongue', aliases: ['tongue'], keywords: 'lingua brincadeira' },
  { emoji: '😜', shortcode: 'stuck_out_tongue_winking_eye', aliases: ['wink_tongue'], keywords: 'crazy brincando lingua' },
  { emoji: '🤪', shortcode: 'zany_face', aliases: ['crazy', 'goofy'], keywords: 'maluco doido zoeira' },
  { emoji: '🤨', shortcode: 'raised_eyebrow', aliases: ['sus', 'skeptical'], keywords: 'desconfiado sobrancelha' },
  { emoji: '🧐', shortcode: 'monocle_face', aliases: ['monocle'], keywords: 'inspect analyzing investigando' },
  { emoji: '🤓', shortcode: 'nerd_face', aliases: ['nerd', 'geek'], keywords: 'glasses oculos inteligente' },
  { emoji: '😎', shortcode: 'sunglasses', aliases: ['cool'], keywords: 'oculos sol descolado legal' },
  { emoji: '🥸', shortcode: 'disguised_face', aliases: ['disguise'], keywords: 'disfarce incognito' },
  { emoji: '🤩', shortcode: 'star_struck', aliases: ['star_eyes', 'wow'], keywords: 'amazed estrelas maravilhado' },
  { emoji: '🥳', shortcode: 'partying_face', aliases: ['party_face'], keywords: 'celebrate birthday festa parabens' },
  { emoji: '😏', shortcode: 'smirk', keywords: 'sly smug safado malicia' },
  { emoji: '😒', shortcode: 'unamused', aliases: ['meh'], keywords: 'bored annoyed entediado' },
  { emoji: '😞', shortcode: 'disappointed', keywords: 'sad decepcionado triste' },
  { emoji: '😔', shortcode: 'pensive', keywords: 'sad thoughtful pensativo triste' },
  { emoji: '😟', shortcode: 'worried', keywords: 'anxious preocupado' },
  { emoji: '😕', shortcode: 'confused', keywords: 'confuso' },
  { emoji: '🙁', shortcode: 'slightly_frowning_face', aliases: ['frown'], keywords: 'sad triste' },
  { emoji: '😣', shortcode: 'persevere', keywords: 'struggle sofrendo' },
  { emoji: '😖', shortcode: 'confounded', keywords: 'frustrated frustrado' },
  { emoji: '😫', shortcode: 'tired_face', aliases: ['tired'], keywords: 'exhausted cansado' },
  { emoji: '😩', shortcode: 'weary', keywords: 'exhausted dramatic exausto' },
  { emoji: '🥺', shortcode: 'pleading_face', aliases: ['pleading', 'puppy_eyes'], keywords: 'beg cute implorando choroso' },
  { emoji: '😢', shortcode: 'cry', aliases: ['sad_tear'], keywords: 'sad tear triste choro lagrima' },
  { emoji: '😭', shortcode: 'sob', aliases: ['crying', 'loudly_crying'], keywords: 'cry sad chorando muito triste' },
  { emoji: '😤', shortcode: 'triumph', aliases: ['huff', 'steam'], keywords: 'angry proud irritado' },
  { emoji: '😠', shortcode: 'angry', aliases: ['mad'], keywords: 'bravo raiva irritado' },
  { emoji: '😡', shortcode: 'rage', aliases: ['pouting_face', 'furious'], keywords: 'mad angry furioso raiva' },
  { emoji: '🤬', shortcode: 'cursing_face', aliases: ['swearing', 'symbols_over_mouth'], keywords: 'angry xingando raiva' },
  { emoji: '🤯', shortcode: 'exploding_head', aliases: ['mind_blown'], keywords: 'shocked chocado mente explodindo' },
  { emoji: '😳', shortcode: 'flushed', aliases: ['embarrassed'], keywords: 'shocked shy vergonha chocado' },
  { emoji: '🥵', shortcode: 'hot_face', aliases: ['hot', 'sweating'], keywords: 'heat calor quente' },
  { emoji: '🥶', shortcode: 'cold_face', aliases: ['cold', 'freezing'], keywords: 'freeze frio gelado' },
  { emoji: '😱', shortcode: 'scream', aliases: ['omg'], keywords: 'scared shocked susto medo' },
  { emoji: '😨', shortcode: 'fearful', aliases: ['scared'], keywords: 'fear medo assustado' },
  { emoji: '😰', shortcode: 'cold_sweat', aliases: ['anxious'], keywords: 'nervous ansioso nervoso' },
  { emoji: '😥', shortcode: 'disappointed_relieved', keywords: 'sad sweat triste' },
  { emoji: '😓', shortcode: 'sweat', keywords: 'stressed suor cansado' },
  { emoji: '🤗', shortcode: 'hugs', aliases: ['hugging_face', 'hug'], keywords: 'abraco carinho' },
  { emoji: '🤔', shortcode: 'thinking', aliases: ['think', 'hmm'], keywords: 'pensando duvida' },
  { emoji: '🫣', shortcode: 'peeking_eye', aliases: ['peek'], keywords: 'espiando vergonha' },
  { emoji: '🤭', shortcode: 'hand_over_mouth', aliases: ['oops', 'giggle'], keywords: 'ops risadinha' },
  { emoji: '🫢', shortcode: 'face_with_open_eyes_and_hand_over_mouth', aliases: ['gasp'], keywords: 'chocado surpreso' },
  { emoji: '🫡', shortcode: 'saluting_face', aliases: ['salute'], keywords: 'respect saudacao continencia' },
  { emoji: '🤫', shortcode: 'shushing_face', aliases: ['shh', 'quiet'], keywords: 'secret silencio segredo' },
  { emoji: '🫠', shortcode: 'melting_face', aliases: ['melting', 'melt'], keywords: 'derretendo calor' },
  { emoji: '🤥', shortcode: 'lying_face', aliases: ['pinocchio', 'liar'], keywords: 'mentira mentiroso' },
  { emoji: '😶', shortcode: 'no_mouth', aliases: ['speechless'], keywords: 'sem palavras mudo' },
  { emoji: '😐', shortcode: 'neutral_face', aliases: ['neutral', 'poker_face'], keywords: 'serio neutro' },
  { emoji: '🫤', shortcode: 'diagonal_mouth', aliases: ['unsure'], keywords: 'duvida meh' },
  { emoji: '😑', shortcode: 'expressionless', keywords: 'deadpan serio' },
  { emoji: '😬', shortcode: 'grimacing', aliases: ['awkward', 'yikes'], keywords: 'careta desconfortavel' },
  { emoji: '🙄', shortcode: 'roll_eyes', aliases: ['eye_roll'], keywords: 'annoyed revirando olhos' },
  { emoji: '😯', shortcode: 'hushed', keywords: 'surprised surpreso' },
  { emoji: '😮', shortcode: 'open_mouth', aliases: ['surprised', 'wow_face'], keywords: 'surpreso boca aberta' },
  { emoji: '😲', shortcode: 'astonished', keywords: 'shocked chocado' },
  { emoji: '🥱', shortcode: 'yawning_face', aliases: ['yawn'], keywords: 'sleepy bored bocejo sono' },
  { emoji: '😴', shortcode: 'sleeping', aliases: ['sleep', 'zzz'], keywords: 'dormindo sono cansado' },
  { emoji: '🤤', shortcode: 'drooling_face', aliases: ['drool'], keywords: 'babando fome' },
  { emoji: '😪', shortcode: 'sleepy', keywords: 'sono cansado' },
  { emoji: '😮‍💨', shortcode: 'exhaling', aliases: ['sigh', 'relief'], keywords: 'suspiro alivio' },
  { emoji: '😵', shortcode: 'dizzy_face', aliases: ['dizzy'], keywords: 'tonto' },
  { emoji: '😵‍💫', shortcode: 'spiral_eyes', aliases: ['woozy_dizzy'], keywords: 'tonto confuso' },
  { emoji: '🤐', shortcode: 'zipper_mouth_face', aliases: ['zipper', 'sealed'], keywords: 'segredo calado' },
  { emoji: '🥴', shortcode: 'woozy_face', aliases: ['drunk', 'tipsy'], keywords: 'bebado tonto' },
  { emoji: '🤢', shortcode: 'nauseated_face', aliases: ['sick', 'gross'], keywords: 'nojo enjoo' },
  { emoji: '🤮', shortcode: 'vomiting_face', aliases: ['vomit', 'puke'], keywords: 'vomitando nojo' },
  { emoji: '🤧', shortcode: 'sneezing_face', aliases: ['sneeze'], keywords: 'espirro gripe' },
  { emoji: '😷', shortcode: 'mask', keywords: 'sick doctor mascara doente' },
  { emoji: '🤒', shortcode: 'thermometer_face', aliases: ['fever'], keywords: 'febre doente' },
  { emoji: '🤕', shortcode: 'head_bandage', aliases: ['hurt'], keywords: 'machucado ferido' },
  { emoji: '🤑', shortcode: 'money_mouth_face', aliases: ['rich'], keywords: 'dinheiro rico' },
  { emoji: '🤠', shortcode: 'cowboy_hat_face', aliases: ['cowboy'], keywords: 'vaqueiro chapeu' },
  { emoji: '😈', shortcode: 'smiling_imp', aliases: ['devil'], keywords: 'evil diabinho malicia' },
  { emoji: '👿', shortcode: 'imp', aliases: ['angry_devil'], keywords: 'diabo bravo' },
  { emoji: '🤡', shortcode: 'clown_face', aliases: ['clown'], keywords: 'palhaco trouxa' },
  { emoji: '💩', shortcode: 'poop', aliases: ['hankey', 'shit'], keywords: 'coco merda' },
  { emoji: '👻', shortcode: 'ghost', keywords: 'halloween fantasma' },
  { emoji: '💀', shortcode: 'skull', aliases: ['dead', 'rip'], keywords: 'caveira morto rindo' },
  { emoji: '☠️', shortcode: 'skull_and_crossbones', aliases: ['pirate'], keywords: 'caveira perigo' },
  { emoji: '👽', shortcode: 'alien', keywords: 'et extraterrestre' },
  { emoji: '👾', shortcode: 'space_invader', keywords: 'game alien jogo' },
  { emoji: '🤖', shortcode: 'robot', aliases: ['bot'], keywords: 'robo ia' },
  { emoji: '🎃', shortcode: 'jack_o_lantern', aliases: ['pumpkin'], keywords: 'halloween abobora' },
  { emoji: '😹', shortcode: 'joy_cat', keywords: 'cat laugh gato rindo' },
  { emoji: '😻', shortcode: 'heart_eyes_cat', keywords: 'cat love gato apaixonado' },
  { emoji: '😿', shortcode: 'crying_cat_face', keywords: 'cat sad gato triste' },

  // Hearts & Symbols
  { emoji: '❤️', shortcode: 'heart', aliases: ['red_heart', 'love'], keywords: 'coracao amor vermelho' },
  { emoji: '💔', shortcode: 'broken_heart', aliases: ['heartbreak'], keywords: 'coracao partido triste termino' },
  { emoji: '❤️‍🔥', shortcode: 'heart_on_fire', aliases: ['burning_heart'], keywords: 'coracao pegando fogo paixao' },
  { emoji: '❤️‍🩹', shortcode: 'mending_heart', aliases: ['healing_heart'], keywords: 'coracao curando' },
  { emoji: '🩷', shortcode: 'pink_heart', keywords: 'coracao rosa' },
  { emoji: '🧡', shortcode: 'orange_heart', keywords: 'coracao laranja' },
  { emoji: '💛', shortcode: 'yellow_heart', keywords: 'coracao amarelo' },
  { emoji: '💚', shortcode: 'green_heart', keywords: 'coracao verde' },
  { emoji: '💙', shortcode: 'blue_heart', keywords: 'coracao azul' },
  { emoji: '🩵', shortcode: 'light_blue_heart', keywords: 'coracao azul claro' },
  { emoji: '💜', shortcode: 'purple_heart', keywords: 'coracao roxo' },
  { emoji: '🖤', shortcode: 'black_heart', keywords: 'coracao preto' },
  { emoji: '🤍', shortcode: 'white_heart', keywords: 'coracao branco' },
  { emoji: '🤎', shortcode: 'brown_heart', keywords: 'coracao marrom' },
  { emoji: '💖', shortcode: 'sparkling_heart', keywords: 'coracao brilhando' },
  { emoji: '💗', shortcode: 'heartpulse', keywords: 'coracao crescendo' },
  { emoji: '💓', shortcode: 'heartbeat', keywords: 'coracao batendo' },
  { emoji: '💞', shortcode: 'revolving_hearts', keywords: 'coracoes girando' },
  { emoji: '💕', shortcode: 'two_hearts', keywords: 'dois coracoes amor' },
  { emoji: '💘', shortcode: 'cupid', keywords: 'coracao flecha cupido' },
  { emoji: '💝', shortcode: 'gift_heart', keywords: 'coracao presente' },
  { emoji: '💋', shortcode: 'kiss_mark', aliases: ['lips'], keywords: 'beijo boca' },
  { emoji: '💯', shortcode: '100', aliases: ['hundred', 'hundred_points'], keywords: 'cem perfeito' },
  { emoji: '💢', shortcode: 'anger', keywords: 'raiva' },
  { emoji: '💥', shortcode: 'boom', aliases: ['collision'], keywords: 'explosao impacto' },
  { emoji: '💫', shortcode: 'dizzy', keywords: 'estrela brilho' },
  { emoji: '💦', shortcode: 'sweat_drops', keywords: 'agua suor gotas' },
  { emoji: '💨', shortcode: 'dash', aliases: ['wind'], keywords: 'vento rapido' },
  { emoji: '💬', shortcode: 'speech_balloon', aliases: ['chat'], keywords: 'balao fala mensagem' },
  { emoji: '💭', shortcode: 'thought_balloon', keywords: 'pensamento' },
  { emoji: '💤', shortcode: 'zzz', keywords: 'sono dormindo' },

  // Hands & People
  { emoji: '🫶', shortcode: 'heart_hands', keywords: 'coracao maos amor' },
  { emoji: '🙌', shortcode: 'raised_hands', aliases: ['hooray'], keywords: 'comemoracao aleluia viva' },
  { emoji: '👏', shortcode: 'clap', aliases: ['applause'], keywords: 'palmas parabens aplauso' },
  { emoji: '🤝', shortcode: 'handshake', keywords: 'acordo parceria aperto de mao' },
  { emoji: '👍', shortcode: 'thumbsup', aliases: ['+1', 'thumbs_up', 'like'], keywords: 'joinha ok sim gostei' },
  { emoji: '👎', shortcode: 'thumbsdown', aliases: ['-1', 'thumbs_down', 'dislike'], keywords: 'nao ruim deslike' },
  { emoji: '👊', shortcode: 'punch', aliases: ['fist_bump'], keywords: 'soco tmj' },
  { emoji: '✊', shortcode: 'fist', keywords: 'punho forca' },
  { emoji: '🤞', shortcode: 'crossed_fingers', aliases: ['fingers_crossed', 'luck'], keywords: 'sorte dedos cruzados' },
  { emoji: '✌️', shortcode: 'v', aliases: ['peace', 'victory'], keywords: 'paz vitoria' },
  { emoji: '🫰', shortcode: 'finger_heart', keywords: 'coracao dedo dinheiro' },
  { emoji: '🤟', shortcode: 'love_you_gesture', keywords: 'te amo rock' },
  { emoji: '🤘', shortcode: 'metal', aliases: ['rock_on'], keywords: 'rock metal' },
  { emoji: '👌', shortcode: 'ok_hand', aliases: ['ok'], keywords: 'perfeito beleza top' },
  { emoji: '🤌', shortcode: 'pinched_fingers', aliases: ['italian', 'chef_kiss'], keywords: 'italiano o que' },
  { emoji: '🤏', shortcode: 'pinching_hand', aliases: ['tiny', 'small'], keywords: 'pouquinho pequeno' },
  { emoji: '👈', shortcode: 'point_left', keywords: 'esquerda dedo' },
  { emoji: '👉', shortcode: 'point_right', keywords: 'direita dedo' },
  { emoji: '👆', shortcode: 'point_up_2', aliases: ['point_up'], keywords: 'cima dedo' },
  { emoji: '👇', shortcode: 'point_down', keywords: 'baixo dedo' },
  { emoji: '☝️', shortcode: 'point_up_index', aliases: ['actually'], keywords: 'um dedo atencao' },
  { emoji: '✋', shortcode: 'raised_hand', aliases: ['stop', 'high_five'], keywords: 'pare mao' },
  { emoji: '👋', shortcode: 'wave', aliases: ['hi', 'bye'], keywords: 'oi tchau aceno' },
  { emoji: '🤙', shortcode: 'call_me_hand', aliases: ['shaka'], keywords: 'me liga de boa' },
  { emoji: '💪', shortcode: 'muscle', aliases: ['strong', 'flex'], keywords: 'forca academia musculo' },
  { emoji: '🖕', shortcode: 'middle_finger', aliases: ['fu'], keywords: 'dedo do meio' },
  { emoji: '🙏', shortcode: 'pray', aliases: ['please', 'thanks', 'namaste'], keywords: 'por favor obrigado amem fe' },
  { emoji: '🫵', shortcode: 'index_pointing_at_the_viewer', aliases: ['pointing_at_you', 'you'], keywords: 'voce apontando' },
  { emoji: '👀', shortcode: 'eyes', keywords: 'olhos olhando ver fofoca' },
  { emoji: '👁️', shortcode: 'eye', keywords: 'olho' },
  { emoji: '🧠', shortcode: 'brain', keywords: 'cerebro inteligente' },
  { emoji: '🫂', shortcode: 'people_hugging', aliases: ['hugging'], keywords: 'abraco' },
  { emoji: '🤦', shortcode: 'facepalm', keywords: 'vergonha alheia' },
  { emoji: '🤷', shortcode: 'shrug', keywords: 'sei la tanto faz' },
  { emoji: '💃', shortcode: 'dancer', keywords: 'dancando festa' },
  { emoji: '🕺', shortcode: 'man_dancing', keywords: 'dancando festa' },
  { emoji: '💅', shortcode: 'nail_care', aliases: ['nails', 'slay'], keywords: 'unha diva deboche' },

  // Nature & Animals
  { emoji: '🔥', shortcode: 'fire', aliases: ['lit', 'flame'], keywords: 'fogo quente chama brabo' },
  { emoji: '✨', shortcode: 'sparkles', aliases: ['magic', 'shine'], keywords: 'brilho estrelas magica' },
  { emoji: '⭐', shortcode: 'star', keywords: 'estrela favorito' },
  { emoji: '🌟', shortcode: 'star2', aliases: ['glowing_star'], keywords: 'estrela brilhando' },
  { emoji: '⚡', shortcode: 'zap', aliases: ['lightning', 'bolt'], keywords: 'raio energia rapido' },
  { emoji: '🌈', shortcode: 'rainbow', keywords: 'arco iris' },
  { emoji: '☀️', shortcode: 'sunny', aliases: ['sun'], keywords: 'sol calor dia' },
  { emoji: '🌙', shortcode: 'moon', aliases: ['crescent_moon'], keywords: 'lua noite' },
  { emoji: '☁️', shortcode: 'cloud', keywords: 'nuvem' },
  { emoji: '🌧️', shortcode: 'rain', aliases: ['cloud_with_rain'], keywords: 'chuva' },
  { emoji: '❄️', shortcode: 'snowflake', aliases: ['snow'], keywords: 'neve frio' },
  { emoji: '🌊', shortcode: 'ocean', aliases: ['wave_water'], keywords: 'mar onda praia' },
  { emoji: '🌹', shortcode: 'rose', keywords: 'rosa flor amor' },
  { emoji: '🥀', shortcode: 'wilted_flower', aliases: ['dead_flower'], keywords: 'flor murcha triste' },
  { emoji: '🌸', shortcode: 'cherry_blossom', keywords: 'flor sakura primavera' },
  { emoji: '🌻', shortcode: 'sunflower', keywords: 'girassol flor' },
  { emoji: '🍀', shortcode: 'four_leaf_clover', aliases: ['clover'], keywords: 'trevo sorte' },
  { emoji: '🐶', shortcode: 'dog', aliases: ['puppy'], keywords: 'cachorro cao' },
  { emoji: '🐱', shortcode: 'cat', aliases: ['kitty'], keywords: 'gato gatinho' },
  { emoji: '🦊', shortcode: 'fox_face', aliases: ['fox'], keywords: 'raposa' },
  { emoji: '🐻', shortcode: 'bear', keywords: 'urso' },
  { emoji: '🐼', shortcode: 'panda_face', aliases: ['panda'], keywords: 'panda' },
  { emoji: '🦁', shortcode: 'lion', keywords: 'leao' },
  { emoji: '🐯', shortcode: 'tiger', keywords: 'tigre' },
  { emoji: '🐸', shortcode: 'frog', keywords: 'sapo' },
  { emoji: '🐵', shortcode: 'monkey_face', aliases: ['monkey'], keywords: 'macaco' },
  { emoji: '🙈', shortcode: 'see_no_evil', keywords: 'macaco vergonha' },
  { emoji: '🙉', shortcode: 'hear_no_evil', keywords: 'macaco ouvidos' },
  { emoji: '🙊', shortcode: 'speak_no_evil', keywords: 'macaco boca' },
  { emoji: '🐔', shortcode: 'chicken', keywords: 'galinha frango' },
  { emoji: '🐧', shortcode: 'penguin', keywords: 'pinguim' },
  { emoji: '🦆', shortcode: 'duck', keywords: 'pato' },
  { emoji: '🦉', shortcode: 'owl', keywords: 'coruja' },
  { emoji: '🐺', shortcode: 'wolf', keywords: 'lobo' },
  { emoji: '🦄', shortcode: 'unicorn', keywords: 'unicornio' },
  { emoji: '🐝', shortcode: 'bee', keywords: 'abelha' },
  { emoji: '🦋', shortcode: 'butterfly', keywords: 'borboleta' },
  { emoji: '🐢', shortcode: 'turtle', keywords: 'tartaruga lento' },
  { emoji: '🐍', shortcode: 'snake', keywords: 'cobra' },
  { emoji: '🐉', shortcode: 'dragon', keywords: 'dragao' },
  { emoji: '🐐', shortcode: 'goat', keywords: 'bode cabra melhor' },

  // Food & Drink
  { emoji: '🍕', shortcode: 'pizza', keywords: 'comida' },
  { emoji: '🍔', shortcode: 'hamburger', aliases: ['burger'], keywords: 'hamburguer lanche' },
  { emoji: '🍟', shortcode: 'fries', keywords: 'batata frita' },
  { emoji: '🌭', shortcode: 'hotdog', keywords: 'cachorro quente' },
  { emoji: '🌮', shortcode: 'taco', keywords: 'mexicano' },
  { emoji: '🍣', shortcode: 'sushi', keywords: 'japones' },
  { emoji: '🍿', shortcode: 'popcorn', keywords: 'pipoca filme fofoca' },
  { emoji: '🍩', shortcode: 'doughnut', aliases: ['donut'], keywords: 'rosquinha doce' },
  { emoji: '🍪', shortcode: 'cookie', keywords: 'biscoito bolacha' },
  { emoji: '🍫', shortcode: 'chocolate_bar', aliases: ['chocolate'], keywords: 'doce' },
  { emoji: '🍰', shortcode: 'cake', aliases: ['shortcake'], keywords: 'bolo fatia' },
  { emoji: '🎂', shortcode: 'birthday', aliases: ['birthday_cake'], keywords: 'aniversario bolo parabens' },
  { emoji: '☕', shortcode: 'coffee', keywords: 'cafe manha' },
  { emoji: '🍺', shortcode: 'beer', keywords: 'cerveja gelada bar' },
  { emoji: '🍻', shortcode: 'beers', aliases: ['cheers'], keywords: 'brinde cerveja saude' },
  { emoji: '🥂', shortcode: 'clinking_glasses', aliases: ['champagne_glasses'], keywords: 'brinde comemoracao' },
  { emoji: '🍷', shortcode: 'wine_glass', aliases: ['wine'], keywords: 'vinho' },
  { emoji: '🍾', shortcode: 'champagne', keywords: 'espumante festa' },

  // Activities, Objects & Symbols
  { emoji: '🎉', shortcode: 'tada', aliases: ['party', 'party_popper'], keywords: 'festa parabens confete' },
  { emoji: '🎊', shortcode: 'confetti_ball', aliases: ['confetti'], keywords: 'festa confete' },
  { emoji: '🎈', shortcode: 'balloon', keywords: 'balao festa' },
  { emoji: '🎁', shortcode: 'gift', aliases: ['present'], keywords: 'presente aniversario' },
  { emoji: '🏆', shortcode: 'trophy', aliases: ['winner'], keywords: 'trofeu campeao vitoria' },
  { emoji: '🥇', shortcode: 'first_place_medal', aliases: ['gold_medal'], keywords: 'primeiro lugar ouro' },
  { emoji: '⚽', shortcode: 'soccer', aliases: ['football'], keywords: 'futebol bola gol' },
  { emoji: '🏀', shortcode: 'basketball', keywords: 'basquete' },
  { emoji: '🎮', shortcode: 'video_game', aliases: ['gaming', 'controller'], keywords: 'jogo videogame' },
  { emoji: '🎵', shortcode: 'musical_note', aliases: ['music'], keywords: 'musica nota' },
  { emoji: '🎶', shortcode: 'notes', keywords: 'musica notas' },
  { emoji: '🎧', shortcode: 'headphones', keywords: 'fone musica' },
  { emoji: '🎤', shortcode: 'microphone', aliases: ['mic'], keywords: 'microfone cantar' },
  { emoji: '🎬', shortcode: 'clapper', aliases: ['movie'], keywords: 'filme cinema' },
  { emoji: '🎨', shortcode: 'art', keywords: 'arte pintura' },
  { emoji: '🚗', shortcode: 'car', keywords: 'carro veiculo' },
  { emoji: '✈️', shortcode: 'airplane', aliases: ['plane', 'flight'], keywords: 'aviao viagem' },
  { emoji: '🚀', shortcode: 'rocket', keywords: 'foguete rapido lancamento' },
  { emoji: '🏠', shortcode: 'house', aliases: ['home'], keywords: 'casa lar' },
  { emoji: '👑', shortcode: 'crown', aliases: ['king', 'queen'], keywords: 'coroa rei rainha' },
  { emoji: '💍', shortcode: 'ring', keywords: 'anel casamento' },
  { emoji: '💎', shortcode: 'gem', aliases: ['diamond'], keywords: 'diamante joia' },
  { emoji: '💰', shortcode: 'moneybag', aliases: ['money'], keywords: 'dinheiro rico grana' },
  { emoji: '💸', shortcode: 'money_with_wings', keywords: 'gastando dinheiro voando' },
  { emoji: '💡', shortcode: 'bulb', aliases: ['idea', 'lightbulb'], keywords: 'ideia lampada' },
  { emoji: '📱', shortcode: 'iphone', aliases: ['phone', 'mobile'], keywords: 'celular telefone' },
  { emoji: '💻', shortcode: 'computer', aliases: ['laptop'], keywords: 'computador notebook' },
  { emoji: '📷', shortcode: 'camera', keywords: 'foto camera' },
  { emoji: '🔒', shortcode: 'lock', keywords: 'cadeado privado seguranca' },
  { emoji: '🔑', shortcode: 'key', keywords: 'chave' },
  { emoji: '📌', shortcode: 'pushpin', aliases: ['pin'], keywords: 'fixar alfinete' },
  { emoji: '📝', shortcode: 'memo', aliases: ['note'], keywords: 'nota anotacao' },
  { emoji: '📅', shortcode: 'calendar', aliases: ['date'], keywords: 'calendario data' },
  { emoji: '⏰', shortcode: 'alarm_clock', aliases: ['clock', 'time'], keywords: 'relogio hora alarme' },
  { emoji: '✅', shortcode: 'white_check_mark', aliases: ['check', 'done'], keywords: 'certo ok feito aprovado' },
  { emoji: '❌', shortcode: 'x', aliases: ['cross', 'no'], keywords: 'errado cancelar nao' },
  { emoji: '⚠️', shortcode: 'warning', aliases: ['alert'], keywords: 'aviso atencao perigo' },
  { emoji: '❓', shortcode: 'question', keywords: 'duvida pergunta interrogacao' },
  { emoji: '❗', shortcode: 'exclamation', aliases: ['important'], keywords: 'importante atencao' },
  { emoji: '🔴', shortcode: 'red_circle', keywords: 'vermelho circulo' },
  { emoji: '🟢', shortcode: 'green_circle', keywords: 'verde circulo' },
  { emoji: '🔵', shortcode: 'blue_circle', keywords: 'azul circulo' },
  { emoji: '🟡', shortcode: 'yellow_circle', keywords: 'amarelo circulo' },
  { emoji: '🇧🇷', shortcode: 'brazil', aliases: ['br'], keywords: 'brasil bandeira' },
  { emoji: '🇺🇸', shortcode: 'us', aliases: ['usa'], keywords: 'estados unidos bandeira' },
]

function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-]+/g, '_')
    .trim()
}

// Lookup map for instant :shortcode: -> emoji replacement (lightest skin tone default).
const EXACT_MAP = new Map<string, string>()
const SEARCH_INDEX = EMOJI_SHORTCODES.map((rawEntry) => {
  const entry: EmojiShortcodeEntry = {
    ...rawEntry,
    emoji: applyLightSkinTone(rawEntry.emoji),
  }
  const names = [entry.shortcode, ...(entry.aliases ?? [])].map(normalizeToken)
  for (const name of names) {
    if (!EXACT_MAP.has(name)) EXACT_MAP.set(name, entry.emoji)
    const spaced = name.replace(/_/g, ' ')
    if (!EXACT_MAP.has(spaced)) EXACT_MAP.set(spaced, entry.emoji)
  }
  const searchBlob = normalizeToken(
    [...names, ...names.map((n) => n.replace(/_/g, ' ')), entry.keywords ?? ''].join(' '),
  )
  return { entry, names, searchBlob }
})

export function findExactEmojiShortcode(raw: string): string | null {
  const key = normalizeToken(raw)
  if (!key) return null
  return EXACT_MAP.get(key) ?? EXACT_MAP.get(key.replace(/\s+/g, '_')) ?? null
}

export function searchEmojiShortcodes(query: string, limit = 8): EmojiShortcodeEntry[] {
  const q = normalizeToken(query)
  if (!q) return []
  const qUnderscore = q.replace(/\s+/g, '_')
  const tokens = q.replace(/_/g, ' ').split(/\s+/).filter(Boolean)

  const scored: Array<{ entry: EmojiShortcodeEntry; score: number }> = []
  for (const item of SEARCH_INDEX) {
    let score = 0
    if (item.names.some((n) => n === qUnderscore)) {
      score = 100
    } else if (item.names.some((n) => n.startsWith(qUnderscore))) {
      score = 80
    } else if (item.names.some((n) => n.includes(qUnderscore))) {
      score = 60
    } else if (tokens.length > 0 && tokens.every((t) => item.searchBlob.includes(t))) {
      score = 40
    }
    if (score > 0) scored.push({ entry: item.entry, score })
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => s.entry)
}
