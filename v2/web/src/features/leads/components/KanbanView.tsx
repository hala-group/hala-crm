import { useState, type DragEvent } from 'react';
import { ClipboardCheck, Clock, MessageCircle } from 'lucide-react';
import type { LeadItem, LeadStage } from '../../../core/api/leads.api';
import { formatPhoneNumber, whatsAppUrl } from '../../../core/utils/format';
import { Avatar, Badge } from '../../../ui';
import { DomainChip } from '../../domains/DomainChip';
import { ServiceChips } from './ServiceChips';

interface KanbanColumnDef {
  id: LeadStage;
  label: string;
  dotColor: string;
}

const COLUMNS: KanbanColumnDef[] = [
  { id: 'interested', label: 'مهتم', dotColor: '#0073E6' },
  { id: 'negotiation', label: 'تفاوض', dotColor: '#D97706' },
  { id: 'converted', label: 'تم التحويل', dotColor: '#159E6E' },
  { id: 'closed', label: 'مغلق', dotColor: '#697386' },
];

export interface KanbanViewProps {
  leads: LeadItem[];
  onSelectLead: (lead: LeadItem) => void;
  onMoveStage: (leadId: string, nextStage: LeadStage) => void;
  onRecordContact: (lead: LeadItem) => void;
}

export function KanbanView({ leads, onSelectLead, onMoveStage, onRecordContact }: KanbanViewProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [mobileStage, setMobileStage] = useState<string>('all');

  const handleDragStart = (e: DragEvent<HTMLDivElement>, lead: LeadItem) => {
    setDraggedId(lead.id);
    e.dataTransfer.setData('text/plain', lead.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: DragEvent<HTMLElement>, colId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverCol !== colId) setDragOverCol(colId);
  };

  const handleDrop = (e: DragEvent<HTMLElement>, targetStage: string) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || draggedId;
    setDraggedId(null);
    setDragOverCol(null);
    if (!id) return;
    const item = leads.find((l) => l.id === id);
    if (item && item.stage !== targetStage) {
      onMoveStage(id, targetStage);
    }
  };

  return (
    <div>
      {/* Mobile column switcher */}
      <div className="kanban-mobile-tabs">
        <button
          type="button"
          className={`segmented-tab ${mobileStage === 'all' ? 'active' : ''}`}
          onClick={() => setMobileStage('all')}
        >
          الكل ({leads.length})
        </button>
        {COLUMNS.map((col) => {
          const count = leads.filter((l) =>
            col.id === 'interested' ? l.stage === 'interested' || l.stage === 'new' : l.stage === col.id,
          ).length;
          return (
            <button
              key={col.id}
              type="button"
              className={`segmented-tab ${mobileStage === col.id ? 'active' : ''}`}
              onClick={() => setMobileStage(col.id)}
            >
              {col.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Board */}
      <div className="kanban-board">
        {COLUMNS.map((col) => {
          const colLeads = leads.filter((l) =>
            col.id === 'interested' ? l.stage === 'interested' || l.stage === 'new' : l.stage === col.id,
          );
          const hiddenOnMobile = mobileStage !== 'all' && mobileStage !== col.id;
          const isDropActive = dragOverCol === col.id;

          return (
            <section
              key={col.id}
              className={`kanban-column ${hiddenOnMobile ? 'kanban-hidden-mobile' : ''} ${
                isDropActive ? 'kanban-column-over' : ''
              }`}
              onDragOver={(e) => handleDragOver(e, col.id)}
              onDragLeave={() => setDragOverCol((prev) => (prev === col.id ? null : prev))}
              onDrop={(e) => handleDrop(e, col.id)}
            >
              <header className="kanban-col-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    className="kanban-col-dot"
                    style={{ backgroundColor: col.dotColor }}
                    aria-hidden="true"
                  />
                  <span className="kanban-col-title">{col.label}</span>
                </div>
                <span className="kanban-col-count tabular-nums">{colLeads.length}</span>
              </header>

              <div className="kanban-col-body">
                {colLeads.length === 0 ? (
                  <div className="kanban-empty">اسحب البطاقة هنا</div>
                ) : (
                  colLeads.map((lead) => {
                    const waUrl = whatsAppUrl(lead.phone);

                    return (
                      <div
                        key={lead.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, lead)}
                        onDragEnd={() => {
                          setDraggedId(null);
                          setDragOverCol(null);
                        }}
                        onClick={() => onSelectLead(lead)}
                        className={`kanban-card ${draggedId === lead.id ? 'kanban-card-dragging' : ''}`}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectLead(lead);
                          }
                        }}
                      >
                        {/* Row 1: Name (start) + Appointment Badge (end) */}
                        <div className="kanban-card-top">
                          <span className="kanban-card-name"><bdi>{lead.name}</bdi></span>
                          {lead.followUpBadge ? (
                            <Badge
                              tone={lead.followUpBadge.tone}
                              icon={<Clock size={11} />}
                              title={lead.followUpBadge.tooltip}
                            >
                              {lead.isStale
                                ? lead.followUpBadge.label.replace('تأخر حرج', 'خامل')
                                : lead.followUpBadge.label}
                            </Badge>
                          ) : null}
                        </div>

                        {/* Row 2: Phone · Place (aligned right, secondary size & color) */}
                        {(lead.phone || lead.location) && (
                          <div className="kanban-card-sub">
                            {lead.phone && (
                              <span dir="ltr" className="tabular-nums">
                                {formatPhoneNumber(lead.phone)}
                              </span>
                            )}
                            {lead.phone && lead.location && (
                              <span aria-hidden="true">·</span>
                            )}
                            {lead.location && (
                              <span
                                className="kanban-card-state"
                                title={lead.location}
                              >
                                {lead.location}
                              </span>
                            )}
                          </div>
                        )}

                        <DomainChip domainId={lead.domainId} />
                        <ServiceChips services={lead.services} />

                        {/* Row 3: 2-line quote with side line (no box), auto bidi + right aligned */}
                        {lead.notesPreview && (
                          <p
                            className="kanban-card-quote"
                            dir="auto"
                            title={lead.notesPreview}
                          >
                            {lead.notesPreview}
                          </p>
                        )}

                        {/* Row 4: Compact Footer */}
                        <div className="kanban-card-footer">
                          <div className="kanban-card-meta-left">
                            <Avatar
                              name={lead.repName}
                              size="xs"
                              title={`المسؤول: ${lead.repName}`}
                            />
                            <span className="kanban-card-last">
                              {lead.lastContactLabel ? `آخر تواصل: ${lead.lastContactLabel}` : 'لم يتم التواصل بعد'}
                            </span>
                          </div>

                          <div
                            className="kanban-card-actions"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="kanban-quick-btn"
                              title="تسجيل نتيجة التواصل"
                              aria-label={`تسجيل نتيجة التواصل مع ${lead.name}`}
                              onClick={() => onRecordContact(lead)}
                            >
                              <ClipboardCheck size={12} />
                            </button>
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="kanban-quick-btn kanban-quick-wa"
                                title={`واتساب ${lead.name}`}
                                aria-label={`واتساب ${lead.name}`}
                              >
                                <MessageCircle size={12} />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
