"""Per-Windows-user DPAPI settings. Never stores a plaintext credential file."""
from __future__ import annotations
import ctypes
from ctypes import wintypes
import json
import math
import os
from pathlib import Path
import re
from urllib.parse import urlparse
from .flow.batch import atomic, exclusive, read

SECRETS = {'openai_key', 'qwen_key', 'deepgram_key', 'slack_webhook'} | {f'gemini_key_{n}' for n in range(1,7)}
DEFAULTS = dict(provider='openai', openai_model='', qwen_model='', qwen_base_url='https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
                openai_key='', qwen_key='', deepgram_key='', slack_webhook='', slack_enabled=False,
                deepgram_model='flux-jack-en', deepgram_endpoint='https://api.deepgram.com/v2/speak', deepgram_speed=1.1, character_reference='',
                flow_project_url='', flow_profile='', flow_chrome='', flow_port=9447,
                image_provider='gflow-cli',gflow_python='integrations/gflow-cli/runtime/python.exe',
                gflow_home=str(Path(os.environ.get('LOCALAPPDATA',str(Path.home())))/'MoneyAtlasStudio/gflow-cli-0.118.0'),gflow_profile='default',gflow_generation_enabled=False,
                width=1920, height=1080, fps=30, image_mode='cover',
                visual_style='cinematic editorial art, 16:9, no readable captions or logos',
                ai_input_token_budget=1000000,ai_output_token_budget=100000,ai_request_output_limit=4096,
                openai_input_usd_per_million='',openai_output_usd_per_million='',openai_cached_usd_per_million='',
                qwen_input_usd_per_million='',qwen_output_usd_per_million='',qwen_cached_usd_per_million='',rtk_proxy_enabled=False,gemini_pause_slack_enabled=True,gemini_model='',gemini_input_usd_per_million='',gemini_output_usd_per_million='',gemini_cached_usd_per_million='',**{f'gemini_key_{n}':'' for n in range(1,7)})


class Blob(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]


def crypt(data: bytes, decrypt=False) -> bytes:
    if os.name != 'nt':
        raise RuntimeError('Secure settings require Windows DPAPI; plaintext fallback is disabled.')
    buf = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte)))
    output = Blob()
    dll = ctypes.WinDLL('crypt32', use_last_error=True)
    dll.CryptProtectData.argtypes = [ctypes.POINTER(Blob),wintypes.LPCWSTR,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(Blob)]
    dll.CryptProtectData.restype = wintypes.BOOL
    dll.CryptUnprotectData.argtypes = [ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(Blob)]
    dll.CryptUnprotectData.restype = wintypes.BOOL
    if decrypt:
        ok = dll.CryptUnprotectData(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output))
    else:
        ok = dll.CryptProtectData(ctypes.byref(source), 'Money Atlas Studio', None, None, None, 1, ctypes.byref(output))
    if not ok:
        raise RuntimeError('Windows could not unlock/save the settings for this user account.')
    try:
        return ctypes.string_at(output.data, output.size)
    finally:
        kernel = ctypes.WinDLL('kernel32')
        kernel.LocalFree.argtypes=[ctypes.c_void_p]
        kernel.LocalFree.restype=ctypes.c_void_p
        kernel.LocalFree(output.data)


def qwen_endpoint(base):
    parsed = urlparse(base)
    legacy = {'dashscope-intl.aliyuncs.com', 'dashscope.aliyuncs.com', 'dashscope-us.aliyuncs.com', 'cn-hongkong.dashscope.aliyuncs.com'}
    workspace = re.fullmatch(r'[A-Za-z0-9-]+\.(?:ap-southeast-1|us-east-1|cn-beijing|cn-hongkong|ap-northeast-1)\.maas\.aliyuncs\.com', parsed.hostname or '')
    if parsed.scheme != 'https' or (parsed.hostname not in legacy and not workspace) or parsed.username or parsed.password or parsed.port or parsed.query or parsed.fragment or parsed.path.rstrip('/') != '/compatible-mode/v1':
        raise ValueError('Use an official Alibaba Cloud Model Studio HTTPS compatible-mode/v1 endpoint for the same region as your API key.')
    return base.rstrip('/') + '/chat/completions'


class SettingsStore:
    def __init__(self, path=None, engine=None):
        self.engine = Path(engine or Path.cwd()).resolve()
        default = Path(os.environ.get('APPDATA', str(Path.home()))) / 'MoneyAtlasStudio-NativeEffects/settings.dpapi'
        self.path = Path(path or os.environ.get('MONEY_ATLAS_SETTINGS_PATH', default))

    def load(self):
        values = dict(DEFAULTS)
        old = read(self.engine/'flow-provider.json', {})
        browser = old.get('browser', {})
        reference=next(iter(old.get('reference_images', [])), '')
        if reference and not Path(reference).is_absolute():reference=str(self.engine/reference)
        values.update(flow_project_url=old.get('default_project_url', ''), flow_profile=os.path.expandvars(browser.get('userDataDir', '')),
                      flow_chrome=os.path.expandvars(browser.get('chromePath', '')), flow_port=browser.get('cdpPort', 9447),character_reference=reference)
        if self.path.exists():
            try:
                values.update(json.loads(crypt(self.path.read_bytes(), decrypt=True)))
            except Exception as exc:
                raise RuntimeError('Saved settings cannot be decrypted. Use the Windows account that saved them.') from exc
        return values

    def public(self):
        values = self.load()
        from .gemini_keys import GeminiKeys
        status=GeminiKeys(values,self.path.with_name('gemini-state.json')).public()
        return {'gemini_status':status,**{k:v for k,v in values.items() if k not in SECRETS}, 'configured': {k:bool(values.get(k)) for k in SECRETS}}

    def save(self, updates):
        if not isinstance(updates, dict) or any(k not in DEFAULTS and k != 'clear_secrets' for k in updates):
            raise ValueError('Invalid settings fields.')
        with exclusive(self.path.with_suffix('.lock')):
            values = self.load()
            for key, value in updates.items():
                if key in SECRETS and not value:
                    continue  # blank password fields keep the saved secret
                if key != 'clear_secrets':
                    values[key] = value
            for key in updates.get('clear_secrets', []):
                if key in SECRETS:
                    values[key] = ''
            if values['provider'] not in {'openai', 'qwen', 'gemini'}:
                raise ValueError('Choose OpenAI, Qwen or Gemini.')
            qwen_endpoint(values['qwen_base_url'])
            if values['flow_project_url'] and not re.fullmatch(r'https://flow\.google\.com/project/[A-Za-z0-9-]+', values['flow_project_url']):
                raise ValueError('Invalid Google Flow project URL.')
            if values['slack_webhook']:
                u = urlparse(values['slack_webhook'])
                if u.scheme != 'https' or u.hostname != 'hooks.slack.com' or not u.path.startswith('/services/') or u.query or u.fragment:
                    raise ValueError('Use a Slack incoming webhook URL.')
            for key in ('openai_model', 'qwen_model', 'gemini_model', 'deepgram_model'):
                if not isinstance(values[key], str) or len(values[key]) > 180:
                    raise ValueError('Invalid model name.')
            if not .5 <= float(values['deepgram_speed']) <= 2:
                raise ValueError('Narration speed must be between 0.5 and 2.')
            if values['deepgram_endpoint'] not in {'https://api.deepgram.com/v1/speak','https://api.deepgram.com/v2/speak'}:
                raise ValueError('Choose the official Deepgram v1 or v2 speak endpoint matching the voice/model.')
            if type(values['slack_enabled']) is not bool or (values['slack_enabled'] and not values['slack_webhook']):
                raise ValueError('Enter a Slack webhook before enabling notifications.')
            if not 320<=int(values['width'])<=7680 or not 180<=int(values['height'])<=4320 or int(values['width']) % 2 or int(values['height']) % 2 or not 1 <= int(values['fps']) <= 120:
                raise ValueError('Use even video dimensions and FPS between 1 and 120.')
            if values['image_mode'] not in {'cover','contain','blur_pad'} or not 1024 <= int(values['flow_port']) <= 65535:
                raise ValueError('Invalid image fit mode or browser port.')
            if type(values['gemini_pause_slack_enabled']) is not bool:raise ValueError('Invalid Gemini pause notification setting.')
            if values['image_provider'] not in {'gflow-cli','google-flow-mcp'} or type(values['gflow_generation_enabled']) is not bool:
                raise ValueError('Choose a supported image provider and a boolean generation gate.')
            if not Path(values['gflow_home']).is_absolute() or not re.fullmatch(r'[\w-]{1,64}',values['gflow_profile']):
                raise ValueError('Use an absolute isolated gflow data directory and a plain profile name.')
            if values['rtk_proxy_enabled'] is not False:
                raise ValueError('RTK proxy is unavailable and unverified locally; proxy routing remains disabled.')
            for key in ('ai_input_token_budget','ai_output_token_budget','ai_request_output_limit'):
                if type(values[key]) is not int or not 1<=values[key]<=100000000:
                    raise ValueError('Use positive whole-number AI token limits.')
            if not 128<=values['ai_request_output_limit']<=32768:
                raise ValueError('Per-request output limit must be between 128 and 32768 tokens.')
            for provider in ('openai','qwen','gemini'):
                for kind in ('input','output','cached'):
                    price=values[provider+'_'+kind+'_usd_per_million']
                    if price!='' and (not math.isfinite(float(price)) or float(price)<0):raise ValueError('Enter nonnegative USD rates per million tokens, or leave them blank for unknown cost.')
            if not isinstance(values['visual_style'],str) or not 1<=len(values['visual_style'].strip())<=1500:
                raise ValueError('Visual style must contain 1–1500 characters.')
            for key in SECRETS:
                if not isinstance(values[key],str) or len(values[key])>4096 or '\r' in values[key] or '\n' in values[key]:
                    raise ValueError('API credentials must be single-line strings of at most 4096 characters.')
            encoded = crypt(json.dumps(values, ensure_ascii=True).encode())
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temp = self.path.with_suffix('.new')
            with temp.open('wb') as handle:
                handle.write(encoded); handle.flush(); os.fsync(handle.fileno())
            os.replace(temp, self.path)
        return self.public()

