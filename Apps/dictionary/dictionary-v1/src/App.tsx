import { useRoute } from './router.ts'
import LanguagesView from './views/LanguagesView.tsx'
import LanguageView from './views/LanguageView.tsx'
import EntryView from './views/EntryView.tsx'
import EntryEditor from './views/EntryEditor.tsx'
import SettingsView from './views/SettingsView.tsx'

export default function App() {
  const route = useRoute()
  switch (route.name) {
    case 'languages':
      return <LanguagesView />
    case 'settings':
      return <SettingsView />
    case 'language':
      return <LanguageView key={route.index} index={route.index} query={route.query} />
    case 'entry':
      return <EntryView key={`${route.index}/${route.file}`} index={route.index} file={route.file} />
    case 'edit':
      return <EntryEditor key={`${route.index}/${route.file}`} index={route.index} file={route.file} initialWord={route.word} />
  }
}
