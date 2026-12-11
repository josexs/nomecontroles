"use client";

import { useState } from "react";
import { Bot, Send, Sparkles, Clock, ShieldCheck, Info, User } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { DemoDataBanner } from "@/components/ui/status";
import { cn } from "@/lib/utils";

type Message = {
  id: string;
  role: "assistant" | "user";
  content: string;
  meta?: {
    source: string;
    updatedAt: string;
    note: string;
  };
};

const suggestions = [
  "¿Hay incidencias en la A-6?",
  "¿Qué cámaras hay disponibles cerca de Valencia?",
  "¿Cómo está la salida de Madrid por la A-42?",
  "¿Qué radares publicados hay en la A-1?",
];

const initialMessages: Message[] = [
  {
    id: "welcome",
    role: "assistant",
    content:
      "Soy Nome AI, el asistente de Nomecontroles. Cuando esté conectado a fuentes validadas, podré responder con información de incidencias, cámaras, rutas y radares publicados, indicando siempre la fuente y la hora de actualización.\n\nAhora mismo estás viendo una interfaz de demostración: no tengo conexión a datos en tiempo real.",
    meta: {
      source: "Sistema Nome AI (demo)",
      updatedAt: "Sin datos en tiempo real",
      note: "Respuesta de ejemplo de interfaz.",
    },
  },
];

function buildDemoResponse(question: string): Message {
  return {
    id: `a-${Date.now()}`,
    role: "assistant",
    content:
      `He recibido tu consulta: “${question}”.\n\nEn esta fase de demostración no puedo consultar fuentes reales ni confirmar el estado del tráfico. Cuando la integración esté activa, responderé con:\n\n• Resumen de la situación\n• Datos relevantes (incidencias, cámaras o ruta)\n• Fuente de cada dato\n• Hora de última actualización\n\nSi falta información o una fuente no está disponible, lo indicaré explícitamente en lugar de inventarla.`,
    meta: {
      source: "Sistema Nome AI (demo)",
      updatedAt: "No disponible — sin conexión a fuentes",
      note: "Respuesta estructural de ejemplo. No contiene datos reales de tráfico.",
    },
  };
}

export function NomeAiView() {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");

  const send = (text: string) => {
    const value = text.trim();
    if (!value) return;
    const userMessage: Message = {
      id: `u-${Date.now()}`,
      role: "user",
      content: value,
    };
    const reply = buildDemoResponse(value);
    setMessages((prev) => [...prev, userMessage, reply]);
    setInput("");
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">Asistente</p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">
            Nome AI
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-[15px]">
            Pregunta sobre el estado de la red en lenguaje natural. El asistente está diseñado para responder
            solo con datos de la plataforma, con fuente y hora de actualización.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-text-secondary">
          <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />
          Modo demostración · sin IA conectada
        </div>
      </div>

      <DemoDataBanner message="Nome AI no está conectado a ningún proveedor ni a fuentes de tráfico reales. Las respuestas muestran el formato previsto y no contienen información real." />

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <Panel className="flex min-h-[640px] flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-brand/25 bg-brand/10 text-brand">
                  <Bot className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-medium text-text-primary">Nome AI</p>
                  <p className="text-xs text-text-secondary">Asistente de tráfico · respuestas con fuente</p>
                </div>
              </div>
              <div className="hidden items-center gap-2 text-xs text-text-secondary sm:flex">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Sin acceso a datos personales
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-5 scrollbar-thin" aria-live="polite" aria-label="Conversación">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={cn(
                    "flex gap-3",
                    message.role === "user" ? "justify-end" : "justify-start",
                  )}
                >
                  {message.role === "assistant" && (
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-raised text-brand">
                      <Bot className="h-4 w-4" aria-hidden="true" />
                    </div>
                  )}
                  <div className={cn("max-w-[92%] sm:max-w-[80%]", message.role === "user" ? "order-1" : "")}>
                    <div
                      className={cn(
                        "rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-line",
                        message.role === "user"
                          ? "bg-brand text-[#11161C] rounded-br-md"
                          : "border border-border bg-background/50 text-text-primary rounded-bl-md",
                      )}
                    >
                      {message.content}
                    </div>
                    {message.meta && (
                      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[11px] text-text-secondary">
                        <span className="inline-flex items-center gap-1">
                          <Info className="h-3 w-3" aria-hidden="true" />
                          {message.meta.source}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {message.meta.updatedAt}
                        </span>
                        <span className="text-warning">{message.meta.note}</span>
                      </div>
                    )}
                  </div>
                  {message.role === "user" && (
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand/10 text-brand">
                      <User className="h-4 w-4" aria-hidden="true" />
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="border-t border-border px-4 py-4 sm:px-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send(input);
                }}
                className="flex items-end gap-2"
              >
                <label htmlFor="nome-ai-input" className="sr-only">
                  Escribe tu pregunta
                </label>
                <textarea
                  id="nome-ai-input"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Pregunta por una carretera, cámara o ruta..."
                  rows={2}
                  className="min-h-[52px] flex-1 resize-none rounded-lg border border-border bg-background/50 px-3 py-2.5 text-sm text-text-primary placeholder:text-text-secondary/70 focus:border-brand/60 focus:outline-none"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send(input);
                    }
                  }}
                />
                <button
                  type="submit"
                  className="inline-flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-lg bg-brand text-[#11161C] transition-colors hover:bg-brand-soft disabled:opacity-50"
                  aria-label="Enviar pregunta"
                  disabled={!input.trim()}
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
              <p className="mt-2 text-[11px] leading-relaxed text-text-secondary">
                Demo de interfaz. No envía datos a ningún servicio de IA. No uses esta herramienta para decisiones de seguridad en carretera.
              </p>
            </div>
          </Panel>
        </div>

        <div className="space-y-5 xl:col-span-4">
          <Panel>
            <div className="border-b border-border px-4 py-4 sm:px-5">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-brand" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-text-primary">Sugerencias</h2>
              </div>
              <p className="mt-1 text-sm text-text-secondary">Ejemplos de preguntas que podrá responder.</p>
            </div>
            <div className="space-y-2 p-4 sm:p-5">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => send(suggestion)}
                  className="w-full rounded-lg border border-border-subtle bg-background/40 px-3 py-3 text-left text-sm text-text-secondary transition-colors hover:border-border hover:bg-surface-raised hover:text-text-primary"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </Panel>

          <Panel>
            <div className="border-b border-border px-4 py-4 sm:px-5">
              <h2 className="font-display text-base font-semibold text-text-primary">Cómo responderá Nome AI</h2>
            </div>
            <div className="space-y-3 p-4 sm:p-5 text-sm text-text-secondary">
              <div className="flex gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-raised text-xs font-semibold text-text-primary">1</span>
                <p>Consulta solo herramientas y datos validados por la plataforma.</p>
              </div>
              <div className="flex gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-raised text-xs font-semibold text-text-primary">2</span>
                <p>Incluye fuente y hora de actualización en cada respuesta.</p>
              </div>
              <div className="flex gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-raised text-xs font-semibold text-text-primary">3</span>
                <p>Si no hay datos, lo dice claramente. No inventa tráfico.</p>
              </div>
              <div className="flex gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-raised text-xs font-semibold text-text-primary">4</span>
                <p>No da instrucciones de seguridad crítica ni modifica sistemas externos.</p>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
