import re
import time
import hashlib
import logging
import httpx
from typing import Optional, Dict, Any
from app.adapters.base import BaseChannelAdapter, NormalizedInboundMessage
from app.core.config import settings

logger = logging.getLogger(__name__)

def parse_lat_lng_from_map_url(map_url: Optional[str]) -> Optional[tuple[float, float]]:
    """Extracts (latitude, longitude) coordinates from Google Maps query URLs."""
    if not map_url:
        return None
    m = re.search(r"(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)", str(map_url))
    if not m:
        return None
    try:
        lat, lng = float(m.group(1)), float(m.group(2))
        if -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0:
            return lat, lng
    except ValueError:
        pass
    return None


class EvolutionGoAdapter(BaseChannelAdapter):
    """
    Adapter for Evolution Go (Whatsmeow client).
    Provides WhatsApp messaging for the GlimsTech AI Healthcare Platform.
    """
    _unsupported_buttons_instances: set = set()
    _unsupported_list_instances: set = set()

    @staticmethod
    def _is_405_error(res: Dict[str, Any]) -> bool:
        err_blob = str(res.get("response") or res.get("error") or "")
        return res.get("status_code") == 405 or "405" in err_blob

    def _try_send_list_for_options(
        self,
        recipient_phone: str,
        text: str,
        options: list,
        title: Optional[str] = None,
        footer: Optional[str] = None,
        button_text: str = "Choose Option",
    ) -> Optional[Dict[str, Any]]:
        """Attempts POST /send/list cleanly if not blocked by 405; returns None when unavailable."""
        clean_opts = [str(o).strip() for o in (options or []) if str(o).strip()]
        if not clean_opts or self.instance_name in self._unsupported_list_instances:
            return None

        clean_phone = re.sub(r"[^0-9]", "", recipient_phone)
        footer_val = footer or (title or "Healthcare Assistant")
        sections = []
        for sec_idx in range(0, min(len(clean_opts), 12), 10):
            chunk = clean_opts[sec_idx:sec_idx + 10]
            rows = [
                {
                    "title": lbl[:24],
                    "description": "",
                    "rowId": f"opt_{sec_idx + r_idx + 1}_{re.sub(r'[^a-zA-Z0-9_]', '', lbl.lower().replace(' ', '_'))}",
                }
                for r_idx, lbl in enumerate(chunk)
            ]
            sections.append({
                "title": (title or "Options")[:24] if sec_idx == 0 else "More Options",
                "rows": rows,
            })

        body_payload = {
            "number": clean_phone,
            "title": (title or "Healthcare Assistant")[:24],
            "description": text,
            "buttonText": (button_text or "Choose Option")[:20],
            "footer": footer_val,
            "footerText": footer_val,
            "sections": sections,
        }
        res = self._post_with_token_retry("/send/list", body_payload)
        if res.get("success"):
            return res

        err_blob = str(res.get("response") or res.get("error") or "")
        if self._is_405_error(res):
            self._unsupported_list_instances.add(self.instance_name)
        logger.warning(f"Evolution /send/list failed ({res.get('status_code')}): {err_blob}")
        return None

    def __init__(self, instance_name: str = "alpha-clinic", api_url: Optional[str] = None, api_key: Optional[str] = None):
        self.instance_name = instance_name
        self.api_url = (api_url or getattr(settings, "EVOLUTION_API_URL", "http://evolution-go:4000")).rstrip("/")
        self.api_key = api_key or getattr(settings, "EVOLUTION_API_KEY", "63558bce778d55e61b438b9bd5a0f72326bbac65d52caf0c6ded8b6a8b081b65")
        self._cached_instance_token: Optional[str] = None

    def normalize_inbound(self, payload: Dict[str, Any]) -> Optional[NormalizedInboundMessage]:
        body = payload.get("body", payload)
        data = body.get("data") or body.get("body", {}).get("data", {})
        info = data.get("Info", {})
        key = data.get("key", {})

        # 1. Filter out self messages
        from_me = data.get("IsFromMe", info.get("IsFromMe", key.get("fromMe", False)))
        if from_me is True:
            return None

        # 2. Extract instance name
        instance = str(body.get("instanceName") or body.get("instance") or body.get("body", {}).get("instanceName") or self.instance_name).strip()

        # 3. Extract chat / sender
        chat = str(info.get("Chat") or data.get("Chat") or key.get("remoteJid", ""))
        
        # Filter out groups, broadcasts, newsletters
        if re.search(r"@(g\.us|broadcast|newsletter)$", chat):
            return None
        if info.get("IsGroup") is True:
            return None

        # 4. Extract message ID
        msg_id = str(data.get("ID") or info.get("ID") or info.get("Id") or key.get("id", "")).strip()
        if not msg_id:
            return None

        # 5. Extract message text (including interactive button / list / nativeFlow / poll vote replies)
        msg_obj = data.get("Message") or data.get("message") or {}
        message_type = "text"
        if isinstance(msg_obj, str):
            text = msg_obj.strip()
        elif isinstance(msg_obj, dict) and msg_obj.get("pollUpdateMessage"):
            poll_upd = msg_obj.get("pollUpdateMessage") or {}
            poll_key = poll_upd.get("pollCreationMessageKey") or {}
            poll_id = str(poll_key.get("ID") or poll_key.get("id") or "").strip()
            if not poll_id:
                return None
            text = f"__POLL_VOTE__:{poll_id}"
            message_type = "poll_vote"
        else:
            btn_resp = msg_obj.get("buttonsResponseMessage") or {}
            list_resp = msg_obj.get("listResponseMessage") or {}
            tpl_btn = msg_obj.get("templateButtonReplyMessage") or {}
            inter_resp = msg_obj.get("interactiveResponseMessage") or {}
            nf_resp = inter_resp.get("nativeFlowResponseMessage") or {}
            nf_text = ""
            if nf_resp.get("paramsJson"):
                try:
                    import json as _json
                    nf_params = _json.loads(nf_resp["paramsJson"]) if isinstance(nf_resp["paramsJson"], str) else nf_resp["paramsJson"]
                    if isinstance(nf_params, dict):
                        nf_text = str(nf_params.get("display_text") or nf_params.get("id") or "").strip()
                except Exception:
                    nf_text = ""
            text = str(
                msg_obj.get("conversation")
                or (msg_obj.get("extendedTextMessage") or {}).get("text")
                or btn_resp.get("selectedDisplayText")
                or btn_resp.get("selectedButtonId")
                or btn_resp.get("selectedButtonID")
                or nf_text
                or list_resp.get("title")
                or (list_resp.get("singleSelectReply") or {}).get("selectedRowId")
                or (list_resp.get("singleSelectReply") or {}).get("selectedRowID")
                or tpl_btn.get("selectedDisplayText")
                or tpl_btn.get("selectedId")
                or tpl_btn.get("selectedID")
                or msg_obj.get("text")
                or data.get("caption")
                or data.get("text")
                or body.get("text")
                or ""
            ).strip()
        if not text:
            return None

        # 6. Extract and clean sender phone number
        candidates = [info.get("SenderAlt"), info.get("Sender"), data.get("Sender"), key.get("remoteJid"), chat]
        valid_candidates = [str(c) for c in candidates if c]
        sender = next((s for s in valid_candidates if "@s.whatsapp.net" in s), valid_candidates[0] if valid_candidates else "")
        
        clean_phone = sender.split("@")[0]
        clean_phone = re.sub(r":\d+$", "", clean_phone)
        clean_phone = re.sub(r"[^0-9]", "", clean_phone)

        if not (7 <= len(clean_phone) <= 16):
            return None

        push_name = str(info.get("PushName") or data.get("PushName") or data.get("pushName") or "Customer")[:80]

        return NormalizedInboundMessage(
            provider="EVOLUTION_GO",
            instance_name=instance,
            provider_message_id=msg_id,
            customer_phone=clean_phone,
            push_name=push_name,
            message_type=message_type,
            text=text,
            raw_payload=payload
        )

    def get_instance_token(self) -> str:
        """
        Resolves the instance token for this instance.
        Evolution Go's /send/text requires the instance token in the 'apikey' header.
        We fetch it using the global API key from /instance/all.
        """
        if self._cached_instance_token:
            return self._cached_instance_token

        try:
            url = f"{self.api_url}/instance/all"
            headers = {"apikey": self.api_key}
            with httpx.Client(timeout=4.0) as client:
                res = client.get(url, headers=headers)
                if res.is_success:
                    instances = res.json().get("data", [])
                    for inst in instances:
                        if inst.get("name") == self.instance_name:
                            self._cached_instance_token = inst.get("token")
                            logger.info(f"Resolved token for Evolution instance '{self.instance_name}'")
                            return self._cached_instance_token
                    # Only auto-select a lone instance when instance_name is unset (never hijack another channel's session)
                    if not self.instance_name and len(instances) == 1 and instances[0].get("token"):
                        self._cached_instance_token = instances[0].get("token")
                        logger.info(f"Using single active instance token from '{instances[0].get('name')}'")
                        return self._cached_instance_token
                    logger.warning(
                        f"Evolution instance '{self.instance_name}' not found on {self.api_url}; refusing cross-instance token fallback."
                    )
        except Exception as e:
            logger.warning(f"Failed to query instance token from {self.api_url}/instance/all: {e}")

        return self.api_key

    def _post_with_token_retry(self, path: str, body: Dict[str, Any], timeout: float = 10.0) -> Dict[str, Any]:
        url = f"{self.api_url}{path}"
        token = self.get_instance_token()
        headers = {"apikey": token, "Content-Type": "application/json"}
        try:
            with httpx.Client(timeout=timeout) as client:
                resp = client.post(url, json=body, headers=headers)
                if resp.status_code == 401 and token != self.api_key:
                    logger.warning(f"Token unauthorized on {path}, retrying with global API key...")
                    headers["apikey"] = self.api_key
                    resp = client.post(url, json=body, headers=headers)

                logger.info(f"Evolution {path} -> HTTP {resp.status_code}")
                return {
                    "success": resp.is_success,
                    "status_code": resp.status_code,
                    "response": resp.json() if resp.is_success else resp.text,
                }
        except Exception as e:
            logger.error(f"Failed Evolution request ({url}): {e}")
            return {"success": False, "status_code": 500, "error": str(e)}

    def send_text_message(self, recipient_phone: str, text: str, **kwargs) -> Dict[str, Any]:
        """Sends WhatsApp text message via Evolution Go API."""
        clean_phone = re.sub(r"[^0-9]", "", recipient_phone)
        return self._post_with_token_retry("/send/text", {"number": clean_phone, "text": text})

    def send_location(
        self,
        recipient_phone: str,
        latitude: float,
        longitude: float,
        name: str = "",
        address: str = "",
    ) -> Dict[str, Any]:
        """Sends a native WhatsApp location pin via Evolution Go (best-effort; map URL is also in text)."""
        clean_phone = re.sub(r"[^0-9]", "", recipient_phone)
        return self._post_with_token_retry(
            "/send/location",
            {
                "number": clean_phone,
                "latitude": float(latitude),
                "longitude": float(longitude),
                "name": name or "Location Pin",
                "address": address or "",
            },
        )

    def _get_with_token_retry(self, path: str, timeout: float = 5.0) -> Dict[str, Any]:
        url = f"{self.api_url}{path}"
        token = self.get_instance_token()
        headers = {"apikey": token}
        try:
            with httpx.Client(timeout=timeout) as client:
                resp = client.get(url, headers=headers)
                if resp.status_code == 401 and token != self.api_key:
                    headers["apikey"] = self.api_key
                    resp = client.get(url, headers=headers)
                return {
                    "success": resp.is_success,
                    "status_code": resp.status_code,
                    "response": resp.json() if resp.is_success else resp.text,
                }
        except Exception as e:
            logger.error(f"Failed Evolution GET ({url}): {e}")
            return {"success": False, "status_code": 500, "error": str(e)}

    def send_poll_message(
        self,
        recipient_phone: str,
        question: str,
        options: list,
        max_answer: int = 1,
    ) -> Dict[str, Any]:
        """
        Sends an interactive single-select WhatsApp Poll via Evolution Go POST /send/poll.
        Renders clickable choices across Desktop, Web, Android, and iOS even when WhatsApp blocks /send/button (405).
        """
        clean_phone = re.sub(r"[^0-9]", "", recipient_phone)
        clean_opts = [str(o).strip()[:100] for o in (options or []) if str(o).strip()]
        # Deduplicate preserving order
        clean_opts = list(dict.fromkeys(clean_opts))[:12]

        if len(clean_opts) < 2:
            return self.send_interactive_options(recipient_phone, question, clean_opts)

        q_text = (question or "Please select an option:").strip()
        # Keep every conversational message at identical standard body font size & support *bold* highlights:
        # WhatsApp Poll titles render larger and ignore *bold*, so dispatch rich/conversational text cleanly first.
        is_substantive_msg = (
            len(q_text) > 48
            or "*" in q_text
            or "\n" in q_text
            or "http" in q_text.lower()
        )
        if is_substantive_msg:
            self.send_text_message(recipient_phone, q_text)
            q_text = "Choose an option:"

        poll_payload = {
            "number": clean_phone,
            "question": q_text,
            "options": clean_opts,
            "maxAnswer": int(max_answer),
        }
        res = self._post_with_token_retry("/send/poll", poll_payload)
        if res.get("success"):
            res["poll_options"] = clean_opts
            return res

        logger.warning(f"Evolution /send/poll failed ({res.get('status_code')}): {res.get('response') or res.get('error')} — falling back to text options.")
        fb = self.send_interactive_options(recipient_phone, question, clean_opts)
        fb["interactive_fallback_reason"] = f"Poll HTTP {res.get('status_code')}: {res.get('response') or res.get('error')}"
        return fb

    def resolve_poll_vote_option(
        self,
        poll_message_id: str,
        vote_message_id: str,
        voter_phone: str,
        candidate_options: list,
    ) -> Optional[str]:
        """
        Resolves a decrypted WhatsApp poll vote SHA-256 hash back to its plaintext option label
        by querying Evolution Go's /polls/{pollMessageId}/results endpoint.
        """
        if not poll_message_id:
            return None

        hash_map = {
            hashlib.sha256(str(opt).strip().encode("utf-8")).hexdigest().lower(): str(opt).strip()
            for opt in (candidate_options or [])
            if str(opt).strip()
        }
        if not hash_map:
            return None

        clean_voter = re.sub(r"[^0-9]", "", voter_phone or "")[-10:]
        for delay in (0.15, 0.25, 0.4, 0.6):
            time.sleep(delay)
            res = self._get_with_token_retry(f"/polls/{poll_message_id}/results")
            if not res.get("success") or not isinstance(res.get("response"), dict):
                continue
            votes = res["response"].get("votes") or []
            matched_vote = None
            for v in reversed(votes):
                if vote_message_id and v.get("voteMessageId") == vote_message_id:
                    matched_vote = v
                    break
                v_ph = re.sub(r"[^0-9]", "", str(v.get("voterPhone") or ""))[-10:]
                if clean_voter and v_ph == clean_voter:
                    matched_vote = v
            if matched_vote:
                sel_opts = matched_vote.get("selectedOptions") or []
                for h_val in sel_opts:
                    h_key = str(h_val).strip().lower()
                    if h_key in hash_map:
                        return hash_map[h_key]
        return None

    def send_button_message(
        self,
        recipient_phone: str,
        text: str,
        buttons: list,
        title: Optional[str] = None,
        footer: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Sends native WhatsApp quick reply buttons (up to 3) via Evolution Go POST /send/button.
        On 405/failure, tries POST /send/list, then falls back cleanly to numbered text options (zero Poll).
        """
        clean_phone = re.sub(r"[^0-9]", "", recipient_phone)
        formatted_buttons = []
        for idx, b in enumerate(buttons[:3], start=1):
            if isinstance(b, str):
                disp = b.strip()[:24]
                b_id = f"btn_{idx}_{re.sub(r'[^a-zA-Z0-9_]', '', disp.lower().replace(' ', '_'))}"
            elif isinstance(b, dict):
                disp = str(b.get("displayText") or b.get("title") or b.get("label") or f"Option {idx}").strip()[:24]
                b_id = str(b.get("id") or f"btn_{idx}_{re.sub(r'[^a-zA-Z0-9_]', '', disp.lower().replace(' ', '_'))}")
            else:
                continue
            formatted_buttons.append({"type": "reply", "displayText": disp[:20], "fullText": disp, "id": b_id})

        if not formatted_buttons:
            return self.send_text_message(recipient_phone, text)

        opts_labels = [b["fullText"] for b in formatted_buttons]

        # 1. Try native /send/button if not cached as 405-blocked
        if self.instance_name not in self._unsupported_buttons_instances:
            footer_val = footer or (title or "Healthcare Assistant")
            body_payload = {
                "number": clean_phone,
                "title": title or "Healthcare Assistant",
                "description": text,
                "footer": footer_val,
                "footerText": footer_val,
                "buttons": [{"type": b["type"], "displayText": b["displayText"], "id": b["id"]} for b in formatted_buttons],
            }
            res = self._post_with_token_retry("/send/button", body_payload)
            if res.get("success"):
                return res
            err_blob = str(res.get("response") or res.get("error") or "")
            if self._is_405_error(res):
                self._unsupported_buttons_instances.add(self.instance_name)
            logger.warning(f"Evolution /send/button failed ({res.get('status_code')}): {err_blob} — trying /send/list.")

        # 2. Try /send/list before numbered fallback
        list_res = self._try_send_list_for_options(recipient_phone, text, opts_labels, title=title, footer=footer)
        if list_res is not None:
            return list_res

        # 3. Clean numbered options fallback (zero Poll)
        fb = self.send_interactive_options(recipient_phone, text, opts_labels)
        fb["fallback_options"] = opts_labels
        fb["interactive_fallback_reason"] = "Buttons & List blocked -> clean numbered text options (zero Poll)"
        return fb

    def send_button_groups(
        self,
        recipient_phone: str,
        text: str,
        groups: list,
        title: Optional[str] = None,
        footer: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Sends 4+ interactive options cleanly:
        1. Tries native POST /send/button groups.
        2. On 405/failure, tries POST /send/list interactive drawer.
        3. Falls back cleanly to numbered options (`1. ...`, `2. ...`) with zero Poll.
        """
        valid_groups = [g for g in (groups or []) if isinstance(g, dict) and g.get("buttons")]
        if not valid_groups:
            return self.send_text_message(recipient_phone, text)

        all_labels = []
        for g in valid_groups:
            for b in g.get("buttons") or []:
                lbl = b.strip() if isinstance(b, str) else str(b.get("displayText") or b.get("title") or "").strip()
                if lbl and lbl not in all_labels:
                    all_labels.append(lbl)

        # 1. Try native /send/button if not cached as 405-blocked
        if self.instance_name not in self._unsupported_buttons_instances:
            first_g = valid_groups[0]
            first_btns = first_g.get("buttons") or []
            first_payload_btns = []
            for idx, b in enumerate(first_btns[:3], start=1):
                disp = b.strip()[:20] if isinstance(b, str) else str(b.get("displayText") or b.get("title") or f"Option {idx}").strip()[:20]
                b_id = f"btn_{idx}" if isinstance(b, str) else str(b.get("id") or f"btn_{idx}")
                first_payload_btns.append({"type": "reply", "displayText": disp, "id": b_id})

            clean_phone = re.sub(r"[^0-9]", "", recipient_phone)
            footer_val = first_g.get("footer") or footer or title or "Healthcare Assistant"
            probe_res = self._post_with_token_retry(
                "/send/button",
                {
                    "number": clean_phone,
                    "title": first_g.get("title") or title or "Healthcare Assistant",
                    "description": text,
                    "footer": footer_val,
                    "footerText": footer_val,
                    "buttons": first_payload_btns,
                },
            )
            if probe_res.get("success"):
                for g in valid_groups[1:]:
                    self.send_button_message(
                        recipient_phone=recipient_phone,
                        text=str(g.get("text") or "More options:"),
                        buttons=g.get("buttons") or [],
                        title=g.get("title") or title,
                        footer=g.get("footer") or footer,
                    )
                return probe_res

            err_blob = str(probe_res.get("response") or probe_res.get("error") or "")
            if self._is_405_error(probe_res):
                self._unsupported_buttons_instances.add(self.instance_name)
            logger.warning(f"Evolution /send/button group failed ({probe_res.get('status_code')}): {err_blob} — trying /send/list.")

        # 2. Try /send/list interactive menu before numbered fallback
        list_res = self._try_send_list_for_options(recipient_phone, text, all_labels, title=title, footer=footer)
        if list_res is not None:
            return list_res

        # 3. Clean numbered options fallback (zero Poll)
        fb = self.send_interactive_options(recipient_phone, text, all_labels)
        fb["fallback_options"] = all_labels
        fb["interactive_fallback_reason"] = "Buttons & List blocked -> clean numbered text options (zero Poll)"
        return fb

    def send_list_message(
        self,
        recipient_phone: str,
        text: str,
        sections: list,
        button_text: str = "Select Option",
        title: Optional[str] = None,
        footer: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Sends an interactive single-select list menu via Evolution Go POST /send/list,
        falling back cleanly to numbered text options (zero Poll) on 405/failure.
        """
        clean_phone = re.sub(r"[^0-9]", "", recipient_phone)
        formatted_sections = []
        flat_titles = []
        for sec_idx, sec in enumerate(sections):
            sec_title = str(sec.get("title") or f"Section {sec_idx + 1}")[:24]
            raw_rows = sec.get("rows") or []
            rows = []
            for row_idx, r in enumerate(raw_rows):
                if isinstance(r, str):
                    r_title = r.strip()[:24]
                    r_desc = ""
                    r_id = f"row_{sec_idx}_{row_idx}_{re.sub(r'[^a-zA-Z0-9_]', '', r_title.lower().replace(' ', '_'))}"
                elif isinstance(r, dict):
                    r_title = str(r.get("title") or f"Option {row_idx + 1}").strip()[:24]
                    r_desc = str(r.get("description") or "").strip()[:72]
                    r_id = str(r.get("rowId") or r.get("id") or f"row_{sec_idx}_{row_idx}")
                else:
                    continue
                rows.append({"title": r_title, "description": r_desc, "rowId": r_id})
                flat_titles.append(r_title)
            if rows:
                formatted_sections.append({"title": sec_title, "rows": rows})

        if not formatted_sections:
            return self.send_text_message(recipient_phone, text)

        if self.instance_name not in self._unsupported_list_instances:
            footer_val = footer or (title or "Healthcare Assistant")
            body_payload = {
                "number": clean_phone,
                "title": title or "Healthcare Assistant",
                "description": text,
                "buttonText": (button_text or "Select Option")[:20],
                "footer": footer_val,
                "footerText": footer_val,
                "sections": formatted_sections,
            }
            res = self._post_with_token_retry("/send/list", body_payload)
            if res.get("success"):
                return res
            err_blob = str(res.get("response") or res.get("error") or "")
            if self._is_405_error(res):
                self._unsupported_list_instances.add(self.instance_name)
            logger.warning(f"Evolution /send/list failed ({res.get('status_code')}): {err_blob} — falling back to numbered options.")

        fb = self.send_interactive_options(recipient_phone, text, flat_titles)
        fb["fallback_options"] = flat_titles
        fb["interactive_fallback_reason"] = "List blocked -> clean numbered text options (zero Poll)"
        return fb

    def send_interactive_options(self, recipient_phone: str, body_text: str, options: Optional[list] = None) -> Dict[str, Any]:
        """Sends structured WhatsApp choice list cleanly over reliable plain text."""
        opts = [str(o).strip() for o in (options or []) if str(o).strip()]
        if not opts:
            return self.send_text_message(recipient_phone, body_text)
        numbered = "\n".join(f"{i}. {opt}" for i, opt in enumerate(opts[:12], start=1))
        full_text = f"{body_text.rstrip()}\n\n{numbered}"
        return self.send_text_message(recipient_phone, full_text)

    def get_connection_status(self) -> Dict[str, Any]:
        url = f"{self.api_url}/instance/status"
        headers = {"apikey": self.get_instance_token()}
        try:
            with httpx.Client(timeout=5.0) as client:
                resp = client.get(url, headers=headers)
                payload = resp.json() if resp.is_success else None
                inner = (payload or {}).get("data") if isinstance(payload, dict) else {}
                connected = bool(inner.get("Connected")) and bool(inner.get("LoggedIn"))
                return {
                    "online": resp.is_success,
                    "connected": connected,
                    "logged_in": bool(inner.get("LoggedIn")),
                    "status_code": resp.status_code,
                    "data": payload,
                }
        except Exception as e:
            return {"online": False, "connected": False, "logged_in": False, "error": str(e)}

    def get_instance_overview(self) -> Dict[str, Any]:
        """Fetches instance metadata (connected, jid, disconnect_reason, webhook) from /instance/all."""
        url = f"{self.api_url}/instance/all"
        headers = {"apikey": self.api_key}
        try:
            with httpx.Client(timeout=5.0) as client:
                resp = client.get(url, headers=headers)
                if not resp.is_success:
                    return {"found": False, "online": False, "status_code": resp.status_code}
                instances = resp.json().get("data") or []
                for inst in instances:
                    if inst.get("name") == self.instance_name:
                        if inst.get("token"):
                            self._cached_instance_token = inst.get("token")
                        return {
                            "found": True,
                            "online": True,
                            "id": inst.get("id"),
                            "name": inst.get("name"),
                            "connected": bool(inst.get("connected")),
                            "jid": inst.get("jid") or "",
                            "disconnect_reason": inst.get("disconnect_reason") or "",
                            "webhook": inst.get("webhook") or "",
                            "events": inst.get("events") or "",
                        }
                return {"found": False, "online": True}
        except Exception as e:
            return {"found": False, "online": False, "error": str(e)}

    def request_pairing_code(
        self,
        phone_number: str,
        subscribe: Optional[list] = None,
        webhook_url: Optional[str] = None,
        reset_stale_session: bool = False,
    ) -> Dict[str, Any]:
        """
        Generates an 8-digit WhatsApp pairing code via Evolution GO POST /instance/pair
        so instances that cannot scan/load QR codes can link directly via phone number.
        """
        clean_digits = re.sub(r"[^0-9]", "", str(phone_number or ""))
        if len(clean_digits) < 7 or len(clean_digits) > 16:
            return {
                "success": False,
                "error": "Enter a valid WhatsApp phone number with country code (e.g. 923127118485).",
            }

        token = self.get_instance_token()
        headers = {"apikey": token, "Content-Type": "application/json"}
        subs = subscribe or ["MESSAGE"]

        try:
            with httpx.Client(timeout=20.0) as client:
                if reset_stale_session:
                    try:
                        client.delete(f"{self.api_url}/instance/logout", headers={"apikey": token})
                        time.sleep(1.0)
                    except Exception as log_err:
                        logger.warning(f"Optional logout before pairing skipped: {log_err}")

                status_resp = client.get(f"{self.api_url}/instance/status", headers={"apikey": token})
                status_data = (status_resp.json().get("data") or {}) if status_resp.is_success else {}
                if status_data.get("Connected") and status_data.get("LoggedIn"):
                    return {
                        "success": False,
                        "already_connected": True,
                        "error": f"Instance '{self.instance_name}' is already connected and logged in.",
                    }

                if not status_data.get("Connected"):
                    connect_body: Dict[str, Any] = {"subscribe": subs}
                    if webhook_url:
                        connect_body["webhookUrl"] = webhook_url
                    client.post(f"{self.api_url}/instance/connect", json=connect_body, headers=headers)
                    time.sleep(1.2)

                pair_body = {"phone": clean_digits, "subscribe": subs}
                pair_resp = client.post(f"{self.api_url}/instance/pair", json=pair_body, headers=headers)
                if pair_resp.is_success:
                    raw = pair_resp.json() or {}
                    data_obj = raw.get("data") or {}
                    code = str(data_obj.get("PairingCode") or data_obj.get("pairingCode") or "").strip()
                    if code:
                        return {
                            "success": True,
                            "instance_name": self.instance_name,
                            "phone": f"+{clean_digits}",
                            "pairing_code": code,
                        }
                    return {"success": False, "error": f"Unexpected Evolution response: {raw}"}

                err_txt = pair_resp.text
                try:
                    err_json = pair_resp.json()
                    err_txt = str(err_json.get("error") or err_json.get("message") or err_txt)
                except Exception:
                    pass
                return {
                    "success": False,
                    "status_code": pair_resp.status_code,
                    "error": err_txt,
                }
        except Exception as e:
            logger.error(f"Evolution pairing request failed ({self.api_url}): {e}")
            return {"success": False, "error": str(e)}
