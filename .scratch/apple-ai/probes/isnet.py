import sys, time, glob, os
import numpy as np, onnxruntime as ort
from PIL import Image
model = os.path.expanduser("~/Library/Application Support/com.stickerpackmaker.desktop/models/isnet-general-use.onnx")
def run(providers, label, files, save):
    t=time.time(); s = ort.InferenceSession(model, providers=providers); print(label, "load", round(time.time()-t,2),"s", s.get_providers())
    name = s.get_inputs()[0].name
    for f in files:
        im = Image.open(f).convert("RGB"); w,h = im.size
        x = np.asarray(im.resize((1024,1024), Image.BILINEAR), dtype=np.float32)
        x = x / max(x.max(), 1e-6) - 0.5
        x = x.transpose(2,0,1)[None]
        t=time.time(); y = s.run(None, {name: x})[0][0,0]; dt=time.time()-t
        y = (y - y.min()) / max(y.max()-y.min(), 1e-6)
        print(label, os.path.basename(f), round(dt*1000), "ms")
        if save: Image.fromarray((y*255).astype(np.uint8)).resize((w,h), Image.LANCZOS).save("out/isnet_"+os.path.basename(f))
files = sorted(glob.glob("in/*.png"))
run(["CPUExecutionProvider"], "cpu", files, True)
run([("CoreMLExecutionProvider", {"ModelFormat":"MLProgram","MLComputeUnits":"ALL"}), "CPUExecutionProvider"], "coreml", files[:3], False)
