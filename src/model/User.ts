import mongoose from "mongoose";
import { Model } from "mongoose";
import { Schema } from "mongoose";


const user = new Schema({
      name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
},{timestamps:true});

const User = mongoose.model("user" , user)


export default User;