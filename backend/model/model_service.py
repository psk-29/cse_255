# model/model_service.py
import os
import pickle
from typing import Optional
from fastapi import FastAPI
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
import pandas as pd
from sklearn.tree import DecisionTreeClassifier
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder
from sklearn.metrics import accuracy_score

MODEL_PATH = os.path.join(os.path.dirname(__file__), "dt_model.pkl")
TRAIN_CSV = os.path.join(os.path.dirname(__file__), "model_logs.csv")  

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class Features(BaseModel):
    accuracy: float
    mean_time: float
    streak: int
    topic_attempts: Optional[int] = 0

def train_from_dataframe(df: pd.DataFrame):
  
    if 'predicted_difficulty' in df.columns:
        labels = df['predicted_difficulty']
    elif 'label' in df.columns:
        labels = df['label']
    else:
       
        def heur(row):
            if row['accuracy'] >= 0.85 and row['streak'] >= 3:
                return 'Hard'
            if row['accuracy'] >= 0.6:
                return 'Medium'
            return 'Easy'
        labels = df.apply(heur, axis=1)

    X = df[['accuracy', 'mean_time', 'streak', 'topic_attempts']].fillna(0)
    y = labels.astype(str)

    le = LabelEncoder()
    y_enc = le.fit_transform(y)

    X_train, X_test, y_train, y_test = train_test_split(X, y_enc, test_size=0.2, random_state=42)

    clf = DecisionTreeClassifier(random_state=42, max_depth=6, min_samples_leaf=3)
    clf.fit(X_train, y_train)

    
    with open(MODEL_PATH, "wb") as f:
        pickle.dump({'model': clf, 'le': le}, f)

    # eval
    preds = clf.predict(X_test)
    acc = accuracy_score(y_test, preds)
    return acc

def load_model():
    if os.path.exists(MODEL_PATH):
        try:
            with open(MODEL_PATH, "rb") as f:
                data = pickle.load(f)
                return data['model'], data['le']
        except Exception as e:
            print("Failed to load model:", e)
            return None, None
    return None, None


model, label_encoder = load_model()
if model is None:
    print("No trained model found. Attempting to train...")
    if os.path.exists(TRAIN_CSV):
        try:
            df = pd.read_csv(TRAIN_CSV)
            acc = train_from_dataframe(df)
            model, label_encoder = load_model()
            print(f"Trained model from CSV; validation accuracy: {acc:.3f}")
        except Exception as e:
            print("Failed to train from CSV:", e)
    else:
        
        print("No CSV found. Generating simulated data for initial training...")
        import numpy as np
        rows = []
        for _ in range(3000):
            acc = np.round(np.random.beta(5,2), 2)  
            mean_time = np.round(np.random.normal(5, 2), 2)
            streak = int(max(0, np.random.poisson(1.2)))
            topic_attempts = int(np.random.randint(0, 20))
            
            if acc >= 0.85 and streak >= 3:
                label = 'Hard'
            elif acc >= 0.6:
                label = 'Medium'
            else:
                label = 'Easy'
            rows.append((acc, mean_time if mean_time>0 else 1.0, streak, topic_attempts, label))
        df = pd.DataFrame(rows, columns=['accuracy','mean_time','streak','topic_attempts','label'])
        try:
            acc = train_from_dataframe(df)
            model, label_encoder = load_model()
            print(f"Trained initial model on simulated data; validation accuracy: {acc:.3f}")
        except Exception as e:
            print("Failed to train on simulated data:", e)

@app.post("/predict-difficulty")
def predict(features: Features):
    global model, label_encoder
    if model is None:
        return {"difficulty": "Medium", "confidence": 0.0, "note": "no-model"}
    x = [[features.accuracy, features.mean_time, features.streak, features.topic_attempts or 0]]
    proba = None
    try:
        if hasattr(model, "predict_proba"):
            probs = model.predict_proba(x)[0]
            idx = int(probs.argmax())
            label = label_encoder.inverse_transform([idx])[0]
            confidence = float(probs[idx])
            return {"difficulty": label, "confidence": confidence}
        else:
            pred = model.predict(x)[0]
            label = label_encoder.inverse_transform([int(pred)])[0]
            return {"difficulty": label, "confidence": 0.0}
    except Exception as e:
        print("Prediction error:", e)
        
        if features.accuracy >= 0.85 and features.streak >= 3:
            return {"difficulty": "Hard", "confidence": 0.7}
        if features.accuracy >= 0.6:
            return {"difficulty": "Medium", "confidence": 0.6}
        return {"difficulty": "Easy", "confidence": 0.6}

@app.post("/retrain")
def retrain():
    global model, label_encoder
    if not os.path.exists(TRAIN_CSV):
        return {"status": "no_csv", "message": f"No training CSV found at {TRAIN_CSV}"}
    try:
        df = pd.read_csv(TRAIN_CSV)
        acc = train_from_dataframe(df)
        model, label_encoder = load_model()
        return {"status": "trained", "accuracy": float(acc)}
    except Exception as e:
        return {"status": "error", "message": str(e)}
