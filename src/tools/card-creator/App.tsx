/** @jsxImportSource preact */
import "./App.css";
import { useStream } from "../../core/hooks/useStream";
import { SegmentedControl } from "../../ui/components/common";
import { useState } from "preact/hooks";
import { SidebarContainer } from "@cards/components/app/SidebarContainer";
import { WorkspaceContainer } from "@cards/components/app/WorkspaceContainer";
import { DomainManager } from "@cards/components/domains/DomainManager";
import { templatesService } from "@cards/services/templatesService";
import { domainService } from "@cards/services/domainService";
import { editorService } from "@cards/services/editorService";
import { customCardsService } from "@cards/services/customCardsService";

export default function App() {
  templatesService.ensureLoaded();
  domainService.ensureLoaded();
  editorService.ensureHashSync();
  customCardsService.list();

  const [showDomainManager, setShowDomainManager] = useState(false);

  const [pane,setPane] = useState("preview");
  const { selectedCard } = useStream(editorService.editor$);
  return (
    <div className="app-shell russian" data-pane={selectedCard ? pane : 'templates'}>
      {selectedCard && <SegmentedControl className="card-panes" tone="gold" layout="equal" label="Панели редактора"
        value={pane} onChange={setPane} options={[
          {value:"templates",label:"Шаблоны"}, {value:"preview",label:"Просмотр"}, {value:"fields",label:"Поля"}
        ]} />}
      <SidebarContainer onSelected={() => setPane("preview")} onOpenDomainManager={() => setShowDomainManager(true)} />
      <WorkspaceContainer onOpenDomainManager={() => setShowDomainManager(true)} />
      {showDomainManager && <DomainManager onClose={() => setShowDomainManager(false)} />}
    </div>
  );
}
