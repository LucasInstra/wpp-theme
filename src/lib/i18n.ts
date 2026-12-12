import { useSyncExternalStore } from 'react'

export type Locale = 'en' | 'pt-BR'

const STORAGE_KEY = 'wui:lang'
const listeners = new Set<() => void>()

function readInitialLocale(): Locale {
  if (typeof window !== 'undefined') {
    try {
      const param = new URLSearchParams(window.location.search).get('lang')?.toLowerCase()
      if (param === 'pt-br' || param === 'pt') return 'pt-BR'
      if (param === 'en' || param === 'en-us') return 'en'
    } catch {
      /* ignore */
    }
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY)
      if (stored === 'pt-BR' || stored === 'en') return stored
    } catch {
      /* ignore */
    }
    try {
      const nav = window.navigator?.language?.toLowerCase() ?? ''
      if (nav.startsWith('pt')) return 'pt-BR'
    } catch {
      /* ignore */
    }
  }
  return 'en'
}

let currentLocale: Locale = readInitialLocale()

export function getLocale(): Locale {
  return currentLocale
}

export function setLocale(next: Locale): void {
  if (next === currentLocale) return
  currentLocale = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* ignore */
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next
  }
  for (const listener of listeners) listener()
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useLocale(): [Locale, (next: Locale) => void] {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale)
  return [locale, setLocale]
}

const PT_BR: Record<string, string> = {
  // Dates & time
  Today: 'Hoje',
  Yesterday: 'Ontem',

  // Navigation & Rail
  Chats: 'Conversas',
  Calls: 'Ligações',
  Status: 'Status',
  Channels: 'Canais',
  Communities: 'Comunidades',
  Settings: 'Configurações',
  'Meta AI': 'Meta AI',
  'Reload extension': 'Recarregar extensão',
  'Switch theme': 'Alternar tema',
  'Dark mode': 'Modo escuro',
  'Light mode': 'Modo claro',

  // Settings
  Profile: 'Perfil',
  'Name, about and photo': 'Nome, recado e foto',
  Privacy: 'Privacidade',
  'Last seen, photo and status': 'Visto por último, foto e status',
  Appearance: 'Aparência',
  'Light or dark theme': 'Tema claro, escuro e idioma',
  Theme: 'Tema',
  System: 'Sistema',
  Light: 'Claro',
  Dark: 'Escuro',
  Language: 'Idioma',
  'Applies to this interface in any WhatsApp Web tab.':
    'Aplica-se a esta interface em qualquer aba do WhatsApp Web.',
  'WPP UI interface': 'Interface WPP UI',
  'Disabling returns to the standard WhatsApp Web on this page, without uninstalling the extension. A "Re-enable" button stays visible on the page to turn it back on.':
    'Desativar retorna ao WhatsApp Web padrão nesta página, sem desinstalar a extensão. Um botão "Reativar" fica visível na página para ligá-la novamente.',
  'Disable WPP UI': 'Desativar WPP UI',
  'Re-enable WPP UI': 'Reativar WPP UI',
  Name: 'Nome',
  About: 'Recado',
  Phone: 'Telefone',
  Save: 'Salvar',
  Saving: 'Salvando',
  Cancel: 'Cancelar',
  Retry: 'Tentar novamente',
  Close: 'Fechar',
  Done: 'Concluir',
  Confirm: 'Confirmar',
  Edit: 'Editar',
  Delete: 'Apagar',
  Remove: 'Remover',
  Back: 'Voltar',
  Next: 'Próximo',
  Previous: 'Anterior',
  Loading: 'Carregando',
  'Loading…': 'Carregando…',
  Search: 'Pesquisar',
  'Change photo': 'Alterar foto',
  'Upload photo': 'Enviar foto',
  'Remove photo': 'Remover foto',
  'Profile updated': 'Perfil atualizado',
  'Name updated': 'Nome atualizado',
  'About updated': 'Recado atualizado',
  'Photo updated': 'Foto atualizada',
  'Could not update profile': 'Não foi possível atualizar o perfil',
  'Could not load profile': 'Não foi possível carregar o perfil',
  'Could not load privacy settings': 'Não foi possível carregar as configurações de privacidade',
  'Last seen': 'Visto por último',
  'Last seen & online': 'Visto por último e online',
  'Profile photo': 'Foto do perfil',
  'Read receipts': 'Confirmações de leitura',
  'Default message timer': 'Duração padrão das mensagens',
  'Blocked contacts': 'Contatos bloqueados',
  Everyone: 'Todos',
  'My contacts': 'Meus contatos',
  Nobody: 'Ninguém',
  'Same as last seen': 'Mesmo que "visto por último"',
  Off: 'Desativado',
  '24 hours': '24 horas',
  '7 days': '7 dias',
  '90 days': '90 dias',
  Unblock: 'Desbloquear',
  Block: 'Bloquear',
  'No blocked contacts': 'Nenhum contato bloqueado',

  // Chat list & Filters
  All: 'Todas',
  Unread: 'Não lidas',
  Favorites: 'Favoritas',
  Groups: 'Grupos',
  Archived: 'Arquivadas',
  'Search or start a new chat': 'Pesquisar ou começar uma nova conversa',
  'Mark all as read': 'Marcar todas como lidas',
  'New chat': 'Nova conversa',
  'New group': 'Novo grupo',
  'No chats found': 'Nenhuma conversa encontrada',
  'No archived chats': 'Nenhuma conversa arquivada',
  'No unread chats': 'Nenhuma conversa não lida',
  'No favorite chats': 'Nenhuma conversa favorita',
  'No groups': 'Nenhum grupo',
  'You: ': 'Você: ',
  You: 'Você',
  'Typing…': 'Digitando…',
  'typing…': 'digitando…',
  'Recording audio…': 'Gravando áudio…',
  'recording audio…': 'gravando áudio…',
  online: 'online',
  Online: 'Online',
  Pin: 'Fixar',
  Unpin: 'Desafixar',
  'Pin chat': 'Fixar conversa',
  'Unpin chat': 'Desafixar conversa',
  Mute: 'Silenciar',
  Unmute: 'Reativar notificações',
  'Mute notifications': 'Silenciar notificações',
  'Unmute notifications': 'Reativar notificações',
  Archive: 'Arquivar',
  Unarchive: 'Desarquivar',
  'Archive chat': 'Arquivar conversa',
  'Unarchive chat': 'Desarquivar conversa',
  'Mark as read': 'Marcar como lida',
  'Mark as unread': 'Marcar como não lida',
  'Delete chat': 'Apagar conversa',
  'Clear chat': 'Limpar conversa',
  'Leave group': 'Sair do grupo',
  'Exit group': 'Sair do grupo',

  // Empty states
  'No chat selected': 'Nenhuma conversa selecionada',
  'Choose a chat from the list. Messages remain end-to-end encrypted, on the same number and account.':
    'Escolha uma conversa na lista. As mensagens continuam protegidas com criptografia de ponta a ponta, no mesmo número e conta.',
  'No calls yet': 'Nenhuma ligação ainda',
  'No status updates': 'Nenhuma atualização de status',
  'No channels': 'Nenhum canal',
  'No communities': 'Nenhuma comunidade',

  // Conversation & Messages
  'Type a message': 'Digite uma mensagem',
  'Search messages': 'Pesquisar mensagens',
  'Search in conversation': 'Pesquisar na conversa',
  'No results': 'Nenhum resultado',
  'Chat info': 'Dados do contato',
  'Group info': 'Dados do grupo',
  'Contact info': 'Dados do contato',
  'Media, links and docs': 'Mídia, links e docs',
  Media: 'Mídia',
  Docs: 'Docs',
  Links: 'Links',
  Participants: 'Participantes',
  'Add participant': 'Adicionar participante',
  'Invite link': 'Link de convite',
  'Copy link': 'Copiar link',
  'Reset link': 'Redefinir link',
  'Disappearing messages': 'Mensagens temporárias',
  Description: 'Descrição',
  'Add group description': 'Adicionar descrição do grupo',
  Reply: 'Responder',
  'Reply privately': 'Responder em particular',
  React: 'Reagir',
  Copy: 'Copiar',
  'Copy text': 'Copiar texto',
  Forward: 'Encaminhar',
  Star: 'Favoritar',
  Unstar: 'Desfavoritar',
  'Pin message': 'Fixar mensagem',
  'Unpin message': 'Desafixar mensagem',
  'Edit message': 'Editar mensagem',
  'Delete message': 'Apagar mensagem',
  'Delete for me': 'Apagar para mim',
  'Delete for everyone': 'Apagar para todos',
  'Message info': 'Dados da mensagem',
  Info: 'Dados',
  Download: 'Baixar',
  Report: 'Denunciar',
  'Save to Favorites': 'Salvar nos Favoritos',
  'Add to Favorites': 'Adicionar aos Favoritos',
  'Remove from Favorites': 'Remover dos Favoritos',
  'Remove from recents': 'Remover das recentes',
  'Copy sticker image': 'Copiar imagem da figurinha',
  'Sticker copied': 'Figurinha copiada',
  'Could not copy the sticker': 'Não foi possível copiar a figurinha',
  'Could not remove the sticker': 'Não foi possível remover a figurinha',
  'Added to Favorites': 'Adicionada aos Favoritos',
  'Could not save sticker': 'Não foi possível salvar a figurinha',
  Edited: 'Editada',
  Forwarded: 'Encaminhada',
  'Forwarded many times': 'Encaminhada com frequência',
  Deleted: 'Apagada',
  'This message was deleted': 'Esta mensagem foi apagada',
  'You deleted this message': 'Você apagou esta mensagem',
  'Waiting for this message. This may take a while.':
    'Aguardando esta mensagem. Isso pode levar um tempo.',
  "You sent a view once message. It can only be opened on the recipient's phone.":
    'Você enviou uma mensagem de visualização única. Ela só pode ser aberta no celular do destinatário.',
  'You received a view once message. For added privacy, you can only open it on your phone.':
    'Você recebeu uma mensagem de visualização única. Para maior privacidade, só é possível abri-la no celular.',
  'View once': 'Visualização única',
  Delivered: 'Entregue',
  Read: 'Lida',
  Played: 'Reproduzida',
  Pending: 'Pendente',
  Failed: 'Falhou',
  'Failed to send': 'Falha ao enviar',
  'Message copied': 'Mensagem copiada',
  Reactions: 'Reações',
  'Click to remove': 'Clique para remover',

  // Message types
  Photo: 'Foto',
  Image: 'Imagem',
  Video: 'Vídeo',
  Audio: 'Áudio',
  'Voice message': 'Mensagem de voz',
  Sticker: 'Figurinha',
  Document: 'Documento',
  Contact: 'Contato',
  Location: 'Localização',
  Poll: 'Enquete',
  GIF: 'GIF',
  Message: 'Mensagem',

  // Composer, Emoji, Stickers, Attach, Media Editor
  Emoji: 'Emoji',
  Stickers: 'Figurinhas',
  Recent: 'Recentes',
  Create: 'Criar',
  'Search emoji': 'Pesquisar emoji',
  'Search GIFs': 'Pesquisar GIFs',
  'Photos & videos': 'Fotos e vídeos',
  'Photo or video': 'Foto ou vídeo',
  Camera: 'Câmera',
  'Create sticker': 'Criar figurinha',
  'Create poll': 'Criar enquete',
  Send: 'Enviar',
  'Add a caption…': 'Adicionar legenda…',
  'Add a caption': 'Adicionar legenda',
  Crop: 'Cortar',
  Draw: 'Desenhar',
  Blur: 'Desfocar',
  Text: 'Texto',
  Rotate: 'Girar',
  Undo: 'Desfazer',
  Reset: 'Redefinir',
  Fill: 'Preencher',
  Fit: 'Ajustar',
  Sound: 'Som',
  Mute_action: 'Mudo',
  Duration: 'Duração',
  FPS: 'FPS',
  Zoom: 'Zoom',
  'Choose image or video': 'Escolher imagem ou vídeo',
  'Drop or choose an image or video': 'Arraste ou escolha uma imagem ou vídeo',
  'Sending…': 'Enviando…',
  'Encoding…': 'Codificando…',

  // Forward / New chat / Reconnect
  'Forward message': 'Encaminhar mensagem',
  'Forward to…': 'Encaminhar para…',
  'Search contacts': 'Pesquisar contatos',
  'Reconnecting…': 'Reconectando…',
  'Disconnected': 'Desconectado',
  'Phone disconnected': 'Celular desconectado',
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const template = currentLocale === 'pt-BR' ? (PT_BR[key] ?? key) : key
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    name in vars ? String(vars[name]) : `{${name}}`,
  )
}

export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  useLocale()
  return t
}
